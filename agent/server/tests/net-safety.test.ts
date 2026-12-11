import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkUrl,
  ipForbidden,
  netHostForbidden,
  resolveHostAllowed,
} from "../src/net-safety.js";

describe("net-safety SSRF 规则集", () => {
  describe("netHostForbidden（主机名级）", () => {
    const blocked = [
      "127.0.0.1",
      "10.0.0.1",
      "192.168.1.1",
      "172.16.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "localhost",
      "foo.local",
      "bar.localhost",
      "baz.internal",
      "[::1]",
      "fe80::1",
      "fd00::1",
      "[::ffff:7f00:1]",
      "[::ffff:a00:1]",
      "[::ffff:c0a8:101]",
      "[::ffff:ac10:1]",
      "[::ffff:a9fe:a9fe]",
      "[::ffff:127.0.0.1]",
    ];
    for (const host of blocked) {
      it(`拦 ${host}`, () => {
        assert.equal(netHostForbidden(host), true, host);
      });
    }

    const allowed = ["example.com", "api.github.com", "8.8.8.8"];
    for (const host of allowed) {
      it(`放 ${host}`, () => {
        assert.equal(netHostForbidden(host), false, host);
      });
    }
  });

  describe("ipForbidden（已解析 IP 级）", () => {
    it("拦 IPv4 私网 / 回环 / 元数据", () => {
      for (const ip of [
        "127.0.0.1",
        "10.0.0.1",
        "192.168.1.1",
        "172.16.0.1",
        "169.254.169.254",
      ]) {
        assert.equal(ipForbidden(ip), true, ip);
      }
    });

    it("拦 IPv6 回环 / ULA / 链路本地 / IPv4-mapped", () => {
      for (const ip of [
        "::1",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:7f00:1",
        "::ffff:10.0.0.1",
      ]) {
        assert.equal(ipForbidden(ip), true, ip);
      }
    });

    it("放公网 IPv4 / IPv6", () => {
      assert.equal(ipForbidden("8.8.8.8"), false);
      assert.equal(ipForbidden("2606:4700::6810:84e5"), false);
    });
  });

  describe("checkUrl（字符串级）", () => {
    const allow = new Set<string>();

    it("非 http 协议各拒一例（file / ftp / gopher）", () => {
      for (const raw of [
        "file:///etc/passwd",
        "ftp://example.com/x",
        "gopher://example.com/x",
      ]) {
        const r = checkUrl(raw, allow);
        assert.equal("error" in r, true, raw);
        assert.equal(r.error, "http_https_only", raw);
      }
    });

    it("内网地址 / 元数据地址拒绝", () => {
      for (const raw of [
        "http://127.0.0.1/",
        "http://10.0.0.1/",
        "http://192.168.1.1/",
        "http://169.254.169.254/latest/meta-data/",
      ]) {
        const r = checkUrl(raw, allow);
        assert.equal("error" in r, true, raw);
        assert.equal(r.error, "forbidden_host", raw);
      }
    });

    it("拒 userinfo", () => {
      const r = checkUrl("http://user:pass@example.com/", allow);
      assert.equal("error" in r, true);
      assert.equal(r.error, "userinfo_forbidden");
    });

    it("放行公网 http/https", () => {
      const ok = checkUrl("https://example.com/a?b=1", allow);
      assert.equal("error" in ok, false);
      assert.equal(ok.url?.hostname, "example.com");
    });

    it("白名单主机跳过私网检查", () => {
      const allowLocal = new Set(["127.0.0.1"]);
      const r = checkUrl("http://127.0.0.1:9999/x", allowLocal);
      assert.equal("error" in r, false);
    });
  });

  describe("resolveHostAllowed（DNS 级）", () => {
    it("localhost 解析到回环 → 拒绝（无需联网）", async () => {
      assert.equal(
        await resolveHostAllowed("localhost", new Set()),
        false,
      );
    });

    it("白名单主机直接放行（不查 DNS）", async () => {
      assert.equal(
        await resolveHostAllowed("127.0.0.1", new Set(["127.0.0.1"])),
        true,
      );
    });

    it("主机名本身私网 → 拒绝（不查 DNS）", async () => {
      assert.equal(
        await resolveHostAllowed("10.0.0.1", new Set()),
        false,
      );
    });
  });
});
