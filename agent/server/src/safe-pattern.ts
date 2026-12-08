/**
 * 受限的正则匹配器（只在本进程内做文本匹配，不派生进程、不拼接命令）。
 *
 * 支持：字面量、`.`、`\d` `\w` `\s`（及大写取反）、字符类 `[a-z]` / `[^a-z]`、
 * 分组 `(...)`、或 `|`、量词 `*` `+` `?` `{m}` `{m,}` `{m,n}`、锚点 `^` `$`。
 * 不支持：反向引用、前后断言、命名组。
 *
 * 为什么不用 `new RegExp`：内核面向不可信模型输出，任意正则可能造成灾难性回溯；
 * 这里用带回溯步数预算的自研匹配器，超预算直接报「pattern too complex」。
 */

export interface SafePattern {
  match(line: string): number | null;
}

interface Budget {
  steps: number;
  limit: number;
}

type Node =
  | { kind: "sequence"; items: Node[] }
  | { kind: "alternation"; options: Node[] }
  | { kind: "literal"; value: string }
  | { kind: "any" }
  | { kind: "class"; negate: boolean; ranges: Array<[number, number]> }
  | { kind: "anchor-start" }
  | { kind: "anchor-end" }
  | { kind: "repeat"; node: Node; min: number; max: number };

const STEP_LIMIT = 200_000;

class Parser {
  private pos = 0;

  constructor(private readonly source: string) {}

  parse(): Node {
    const node = this.parseAlternation();
    if (this.pos !== this.source.length) {
      throw new Error("unexpected token at " + this.pos);
    }
    return node;
  }

  private peek(): string {
    return this.source[this.pos] ?? "";
  }

  private next(): string {
    const char = this.peek();
    this.pos += 1;
    return char;
  }

  private eat(char: string): boolean {
    if (this.peek() === char) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  private parseAlternation(): Node {
    const options = [this.parseSequence()];
    while (this.eat("|")) {
      options.push(this.parseSequence());
    }
    return options.length === 1 ? options[0]! : { kind: "alternation", options };
  }

  private parseSequence(): Node {
    const items: Node[] = [];
    while (this.pos < this.source.length) {
      const char = this.peek();
      if (char === "|" || char === ")") break;
      items.push(this.parseQuantified());
    }
    return { kind: "sequence", items };
  }

  private parseQuantified(): Node {
    let node = this.parseAtom();
    for (;;) {
      const char = this.peek();
      if (char === "*") {
        this.pos += 1;
        node = { kind: "repeat", node, min: 0, max: Number.POSITIVE_INFINITY };
        continue;
      }
      if (char === "+") {
        this.pos += 1;
        node = { kind: "repeat", node, min: 1, max: Number.POSITIVE_INFINITY };
        continue;
      }
      if (char === "?") {
        this.pos += 1;
        node = { kind: "repeat", node, min: 0, max: 1 };
        continue;
      }
      if (char === "{") {
        const tail = this.source.slice(this.pos);
        const match = tail.match(/^\{(\d+)(,(\d*)?)?\}/);
        if (!match) break;
        this.pos += match[0].length;
        const min = Number(match[1]);
        const max =
          match[2] === undefined
            ? min
            : match[3]
              ? Number(match[3])
              : Number.POSITIVE_INFINITY;
        if (max < min) throw new Error("invalid repeat range");
        node = { kind: "repeat", node, min, max };
        continue;
      }
      break;
    }
    return node;
  }

  private parseAtom(): Node {
    const char = this.next();
    if (char === "(") {
      const node = this.parseAlternation();
      if (!this.eat(")")) throw new Error("missing )");
      return node;
    }
    if (char === "[") return this.parseClass();
    if (char === ".") return { kind: "any" };
    if (char === "^") return { kind: "anchor-start" };
    if (char === "$") return { kind: "anchor-end" };
    if (char === "\\") {
      const escaped = this.next();
      if (escaped === "d" || escaped === "D") {
        return {
          kind: "class",
          negate: escaped === "D",
          ranges: [[48, 57]],
        };
      }
      if (escaped === "w" || escaped === "W") {
        return {
          kind: "class",
          negate: escaped === "W",
          ranges: [
            [48, 57],
            [65, 90],
            [95, 95],
            [97, 122],
          ],
        };
      }
      if (escaped === "s" || escaped === "S") {
        return {
          kind: "class",
          negate: escaped === "S",
          ranges: [
            [9, 13],
            [32, 32],
            [0xa0, 0xa0],
          ],
        };
      }
      if (escaped === "") throw new Error("dangling escape");
      return { kind: "literal", value: escaped };
    }
    if (char === "" || char === ")" || char === "*" || char === "+" || char === "?") {
      throw new Error("unexpected token");
    }
    return { kind: "literal", value: char };
  }

  private parseClass(): Node {
    const negate = this.eat("^");
    const ranges: Array<[number, number]> = [];
    let closed = false;
    while (this.pos < this.source.length) {
      let char = this.next();
      if (char === "]") {
        closed = true;
        break;
      }
      if (char === "\\") {
        char = this.next();
        if (char === "d") {
          ranges.push([48, 57]);
          continue;
        }
        if (char === "w") {
          ranges.push([48, 57], [65, 90], [95, 95], [97, 122]);
          continue;
        }
        if (char === "s") {
          ranges.push([9, 13], [32, 32], [0xa0, 0xa0]);
          continue;
        }
      }
      const start = char.codePointAt(0) ?? 0;
      if (this.peek() === "-" && this.source[this.pos + 1] !== "]") {
        this.pos += 1;
        const endChar = this.next();
        const end = endChar.codePointAt(0) ?? start;
        ranges.push([start, end]);
      } else {
        ranges.push([start, start]);
      }
    }
    if (!closed) throw new Error("missing ]");
    return { kind: "class", negate, ranges };
  }
}

function mergePositions(target: number[], source: number[]): void {
  for (const value of source) {
    if (!target.includes(value)) target.push(value);
  }
}

function matchNode(node: Node, text: string, position: number, budget: Budget): number[] {
  budget.steps += 1;
  if (budget.steps > budget.limit) {
    throw new Error("pattern too complex to evaluate");
  }
  switch (node.kind) {
    case "literal":
      return text[position] === node.value ? [position + 1] : [];
    case "any":
      return position < text.length && text[position] !== "\n" ? [position + 1] : [];
    case "class": {
      if (position >= text.length) return [];
      const code = text.charCodeAt(position);
      const inside = node.ranges.some(([start, end]) => code >= start && code <= end);
      return inside !== node.negate ? [position + 1] : [];
    }
    case "anchor-start":
      return position === 0 ? [position] : [];
    case "anchor-end":
      return position === text.length ? [position] : [];
    case "alternation": {
      const result: number[] = [];
      for (const option of node.options) {
        mergePositions(result, matchNode(option, text, position, budget));
      }
      return result;
    }
    case "sequence": {
      let positions = [position];
      for (const item of node.items) {
        const next: number[] = [];
        for (const current of positions) {
          mergePositions(next, matchNode(item, text, current, budget));
        }
        positions = next;
        if (positions.length === 0) return [];
      }
      return positions;
    }
    case "repeat": {
      const results: number[] = [];
      let frontier = [position];
      let count = 0;
      for (;;) {
        if (count >= node.min) mergePositions(results, frontier);
        if (count === node.max) break;
        const next: number[] = [];
        for (const current of frontier) {
          const ends = matchNode(node.node, text, current, budget);
          for (const end of ends) {
            if (end !== current && !next.includes(end)) next.push(end);
          }
        }
        if (next.length === 0) break;
        frontier = next;
        count += 1;
      }
      return results;
    }
  }
}

export function compileSafePattern(source: string): SafePattern {
  if (source.length > 500) throw new Error("pattern is too long");
  const ast = new Parser(source).parse();
  return {
    match(line: string): number | null {
      const budget: Budget = { steps: 0, limit: STEP_LIMIT };
      for (let index = 0; index <= line.length; index += 1) {
        budget.steps += 1;
        if (budget.steps > budget.limit) {
          throw new Error("pattern too complex to evaluate");
        }
        if (matchNode(ast, line, index, budget).length > 0) return index;
      }
      return null;
    },
  };
}
