import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { loadConfig, parseExtraModels } from "../src/config.js";

const ORIGINAL_MODELS = process.env.AGENT_MODELS;
const ORIGINAL_KEY = process.env.PRISM_TEST_EXTRA_KEY;

afterEach(() => {
  if (ORIGINAL_MODELS === undefined) delete process.env.AGENT_MODELS;
  else process.env.AGENT_MODELS = ORIGINAL_MODELS;
  if (ORIGINAL_KEY === undefined) delete process.env.PRISM_TEST_EXTRA_KEY;
  else process.env.PRISM_TEST_EXTRA_KEY = ORIGINAL_KEY;
});

describe("多模型环境配置（AGENT_MODELS）", () => {
  it("空值返回空数组；支持直配 apiKey 与 apiKeyEnv，默认值正确归一", () => {
    assert.deepEqual(parseExtraModels(undefined), []);
    assert.deepEqual(parseExtraModels("  "), []);
    process.env.PRISM_TEST_EXTRA_KEY = "sk-from-env";
    const models = parseExtraModels(
      JSON.stringify([
        {
          name: "deepseek-flash",
          baseUrl: "https://api.example.com/v1",
          apiKey: "sk-direct",
        },
        {
          name: "qwen-plus",
          baseUrl: "https://dashscope.example.com/v1",
          apiKeyEnv: "PRISM_TEST_EXTRA_KEY",
          temperature: 0.5,
          timeoutMs: 60000,
          minIntervalMs: 250,
        },
      ]),
    );
    assert.equal(models.length, 2);
    assert.equal(models[0]?.apiKey, "sk-direct");
    assert.equal(models[0]?.temperature, 0.2);
    assert.equal(models[0]?.timeoutMs, 120000);
    assert.equal(models[0]?.minIntervalMs, 0);
    assert.equal(models[1]?.apiKey, "sk-from-env");
    assert.equal(models[1]?.temperature, 0.5);
    assert.equal(models[1]?.timeoutMs, 60000);
    assert.equal(models[1]?.minIntervalMs, 250);
  });

  it("非法配置启动即报错（JSON/数组/名称/地址/Key/重复/保留名）", () => {
    assert.throws(() => parseExtraModels("{not json"), /valid JSON/);
    assert.throws(() => parseExtraModels(JSON.stringify({})), /JSON array/);
    assert.throws(
      () =>
        parseExtraModels(
          JSON.stringify([{ baseUrl: "https://x.example/v1", apiKey: "k" }]),
        ),
      /missing name/,
    );
    assert.throws(
      () =>
        parseExtraModels(
          JSON.stringify([{ name: "prism-demo", baseUrl: "https://x.example/v1", apiKey: "k" }]),
        ),
      /reserved/,
    );
    assert.throws(
      () =>
        parseExtraModels(
          JSON.stringify([{ name: "m1", baseUrl: "ftp://x.example/v1", apiKey: "k" }]),
        ),
      /invalid baseUrl/,
    );
    assert.throws(
      () =>
        parseExtraModels(
          JSON.stringify([{ name: "m1", baseUrl: "https://x.example/v1" }]),
        ),
      /no apiKey/,
    );
    assert.throws(
      () =>
        parseExtraModels(
          JSON.stringify([
            { name: "m1", baseUrl: "https://x.example/v1", apiKey: "k" },
            { name: "m1", baseUrl: "https://y.example/v1", apiKey: "k" },
          ]),
        ),
      /duplicate model name/,
    );
    assert.throws(
      () =>
        parseExtraModels(
          JSON.stringify([
            { name: "m1", baseUrl: "https://x.example/v1", apiKey: "k", temperature: -1 },
          ]),
        ),
      /invalid temperature/,
    );
  });

  it("loadConfig 读取 AGENT_MODELS 进入 extraModels（缺省不出现该字段）", () => {
    delete process.env.AGENT_MODELS;
    assert.equal(loadConfig().extraModels, undefined);
    process.env.AGENT_MODELS = JSON.stringify([
      { name: "m-extra", baseUrl: "https://x.example/v1", apiKey: "k" },
    ]);
    const cfg = loadConfig();
    assert.equal(cfg.extraModels?.length, 1);
    assert.equal(cfg.extraModels?.[0]?.name, "m-extra");
  });
});
