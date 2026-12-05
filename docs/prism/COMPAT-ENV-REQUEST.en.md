# Runtime Compatibility Environment Request

**To:** Partner / Platform Engineering team
**From:** Prism Agent team
**Date:** 2026-12-02
**Requested by:** ____ / ____ / ____
**Response requested by:** ____ / ____ / ____

> **What this product is:** Prism Agent is a **consumer-facing agent application** — a personal
> desktop agent, not an enterprise workflow suite. This exercise is **not** about building a
> product for you. It is about making sure our app **runs on the stacks your organisation runs**,
> because many of our users sit inside enterprise networks and managed desktops.
> We are asking for a small amount of **read-only environment data** so that we never tell a user
> "your OS is not supported" without having checked.

---

## 1. What we are asking you to do

Run one **read-only script** on each target machine. It reports:

| | |
|---|---|
| OS distribution & build | CPU model & architecture |
| Node.js runtime version | Whether the built-in SQLite storage layer works |
| TLS trust chain | npm registry reachability |
| Filesystem semantics | Available memory / CPU |

The script takes **~10 seconds**, installs **nothing**, changes **no configuration**, and requires
**no root/sudo**.

---

## 2. What the script will *not* do (please have your security team read this)

We fully expect this request to go through a security review, so here are the boundaries in
writing:

| # | Commitment | Detail |
|---|---|---|
| 1 | **Reads no business data** | The script only reads OS metadata (version, arch, memory, CPU model, filesystem attributes). It **does not open, list, or traverse any project directory, document, or database.** |
| 2 | **Reads no credentials** | It does not read SSH keys, environment-variable secrets, npm credentials, keychains, or anything resembling a credential. |
| 3 | **Makes no outbound calls that transmit data** | The only network action is **one HTTPS handshake** to verify the TLS trust chain. It sends no data and contacts no server of ours. Fully disable with `--no-network`. |
| 4 | **Modifies nothing** | No packages installed, no configuration or registry changes, no writes outside the temporary directory. The single write is a **temporary SQLite file** used to verify storage capability, **deleted immediately afterwards**. |
| 5 | **Zero dependencies** | Node.js built-in modules only. **No `npm install`, no network fetch of any kind.** |
| 6 | **Source is attached** | The complete script source ships with this request. Read it before running it; every output field has a visible source. |
| 7 | **No credential-class data is collected** | Output contains environment attributes only. The two path-valued fields (temp dir, home dir) exist to check multi-user isolation behaviour and can be removed before you send the file back. |

> **Privileges required:** a normal user account. **No root / sudo needed.**
> The only step that might need elevated rights is *installing Node.js 22+*, which is entirely your
> team's decision.

---

## 3. Which machines we need

Any test environment you can log into is sufficient — no need for a dedicated or physical host.

| ID | Distribution & version | Architecture | Priority | Why |
|---|---|---|---|---|
| **O1** | Ubuntu 24.04 LTS | x86_64 | **Required** | The dominant enterprise Linux baseline |
| **O2** | Ubuntu 24.04 LTS | arm64 (AWS Graviton) | **Required** | ARM cloud instances are now common |
| **O3** | Debian 12 | x86_64 | **Required** | Widely used for servers and appliances |
| **O4** | Debian 12 | arm64 | Recommended | ARM servers, edge and SBC deployments |
| **O5** | RHEL 9 / Rocky Linux 9 / AlmaLinux 9 | x86_64 | Recommended | Enterprise Linux, strictest libc baseline |
| **O6** | macOS 15 (Sequoia) or 14 (Sonoma) | arm64 | Recommended | Consumer desktop, Apple Silicon |
| **O7** | Windows 11 | x86_64 | Recommended | Consumer desktop, Windows path |

**If resources are tight, please start with O1 only.** The compatibility matrix is filled in
**cell by cell** — a partial result is directly useful, and we will continue with the remaining
rows as they become available.

**Per machine, please also tell us:**
- the **exact** version and build number (e.g. `Ubuntu 24.04.1 LTS`, `macOS 15.3`, `Windows 11 23H2 build 22631`);
- whether the machine is a **typical configuration** for your organisation (we use it for capacity planning).

> **China-domestic OS stacks** (Kylin V10 SP3, UnionTech UOS 20, openEuler 22.03) are covered by a
> separate request — see the appendix. The probe script and the criteria are identical; only the
> machine list differs.

---

## 4. What to pre-install on each machine

| # | Item | Requirement | Required? | Consequence if unmet |
|---|---|---|---|---|
| 1 | **Node.js** | **≥ 22.13** (or ≥ 24). Must be an official build **for the target architecture** (x86_64 / arm64) | **Yes** | Our storage layer uses `node:sqlite`, built into Node ≥ 22.5. **An older Node means the storage design changes** (PostgreSQL driver instead), which changes both the delivery shape and the effort |
| 2 | **Permission to install Node 22+** | Can your admin install it? Offline tarballs/installer can be provided by us | **Yes** | Same as above |
| 3 | **If Node 22+ cannot be installed** | **Please still run the probe** (Node ≥ 18 is enough to run it) and return the "not available" result | — | That result **is** the conclusion we need — it is not a failure |
| 4 | **An HTTPS endpoint** | One reachable HTTPS URL, to validate the certificate trust chain (set via `PRISM_PROBE_URL`) | Recommended | The TLS row is recorded as "not tested" — **never as "passed"** |
| 5 | **npm registry** | Public npmjs.org, or your internal mirror (the probe reads `npm_config_registry` first) | Optional | Dependency-install path validation |
| 6 | **Disk / memory** | ≥ 2 GB free disk, ≥ 4 GB RAM | Recommended | Capacity baseline |
| 7 | **macOS only** | Node arm64 build (Apple Silicon) | Recommended | — |

**Not required:** any npm package, any database, Python, Java, Docker, or our software.
The probe is a **single dependency-free file** — copy it over and run `node xinchuang-probe.mjs`.

---

## 5. Field procedure (three steps)

> Source: the attached `xinchuang-probe.mjs` (single file, zero dependencies, ~400 lines).
> It is also available from our download URL if the machine has network access.

### Step 1 — place the probe

```bash
cp xinchuang-probe.mjs /tmp/
# or, on a networked machine:
curl -O <download-url>/xinchuang-probe.mjs
```

### Step 2 — run it (as a normal user, ~10 seconds)

```bash
cd /tmp

# A. Human-readable report — run this first, it is easy to eyeball on site
node xinchuang-probe.mjs

# B. Machine-readable file for hand-back (name it so we can route it back to the right row)
PRISM_PROBE_URL=https://your-internal-https-endpoint \
  node xinchuang-probe.mjs --json > probe-O2-arm64.json
```

> If you see `node:sqlite module not found` — that is a **valid conclusion, not a broken script**.
> Just run the `--json` form as well and send it back.
> On a fully isolated network use `--no-network`; the registry and TLS rows are then recorded as
> "not tested" (**not** as passed).

### Step 3 — hand the file back

See §6.

---

## 6. How to send the results back (pick one)

| Method | What to do | When |
|---|---|---|
| **A. File attachment** *(preferred)* | Attach `probe-<ID>-<arch>.json` to an email or ticket | Machine can reach mail/ticketing, or you have a standard channel |
| **B. Paste the text** | Paste the output of `node xinchuang-probe.mjs` | Terminal-only access. **Prefer the JSON** — it carries more fields |
| **C. Offline media** | Copy the JSON to a USB stick / shared drive and hand it over | Fully isolated environments |

**Please include alongside the file:**
1. the machine's **matrix ID** (O1–O7) and **architecture**;
2. the **Node version** and **where Node came from** (system package / official tarball / offline installer);
3. whether there is a **corporate CA** in the trust store, and whether it is exposed to Node via `NODE_EXTRA_CA_CERTS`;
4. **any temporary change made to the machine for this exercise** (we will ask for it to be reverted).

---

## 7. What happens after you send it

1. We **read only the JSON**. We do not ask for, and will not accept, business environments, accounts, or data.
2. If a row **fails**, we propose a **workaround first** and only then a requirement.
3. If our software needs a change on your side (for example, Node 22+), we **provide the offline
   installer and instructions** and own the verification.
4. The probe **exits when finished** — it does not persist, does not auto-start, does not write a
   startup entry, and leaves no service behind.
5. **Turnaround:** we return a first-pass compatibility table within **2 working days** of receiving
   the JSON — each row marked *feasible / not feasible / feasible with conditions*, plus
   workarounds for any row that does not pass.

---

## 8. Frequently asked questions

**Q1. Is running this risky?**
It reads OS metadata only. The single write is a temporary SQLite file in the temp directory, deleted immediately. The source is attached — please read it before running.

**Q2. Do you need root?**
No. The script never requires elevation. Only installing Node 22+ is your team's call.

**Q3. Will it touch our data?**
No. It does not open or traverse any business directory. Workspace-listing and file-access capabilities are a product feature and are entirely absent from this script.

**Q4. Why several machines?**
x86_64 and arm64 differ in Node availability, SQLite behaviour, and TLS stacks. A result from one
architecture cannot be generalised to the other, so each cell of the matrix is measured separately.

**Q5. Could we just test our fastest machine first?**
Yes — please send O1 first. We proceed cell by cell with whatever arrives, but our final
compatibility statement covers only what we actually measured. **We will not write "supported"
for a stack we did not test.**

**Q6. The network is fully closed. What then?**
Use `--no-network`. The registry and TLS rows are recorded as "not tested"; the other eight are
still produced. If an internal HTTPS endpoint is reachable, point `PRISM_PROBE_URL` at it instead.

**Q7. Will the probe change our TLS configuration?**
No. It only **reads** `NODE_TLS_REJECT_UNAUTHORIZED` and related variables and reports them back.
We care about this specifically because **the model API key is sent in a request header** — if
certificate verification is disabled, that key is effectively plaintext on the wire.

**Q8. Do we need to install your product?**
No. This step is an environment compatibility check only: nothing is installed, deployed, or run.

**Q9. Which Node.js version do you actually need, and why 22.13 specifically?**
≥ 22.13 is the floor where `--env-file` is stable, which we use for secret-free configuration;
the storage layer additionally needs 22.5 for the built-in `node:sqlite` module. Node 24 LTS is
preferred where available.

---

## 9. Acknowledgement (please fill in and return)

```
Matrix ID (O1–O7): ________________
Distribution & exact build: ____________________________
Architecture:  □ x86_64   □ arm64   □ arm64 (Graviton)   □ other: ________
Node version (`node -v`): ________________
Node ≥ 22.13 installed?   □ yes (source: __________)   □ no   □ not permitted
Reachable HTTPS endpoint for the probe?  □ yes (__________)   □ no
Corporate CA:  □ none   □ present (exposed via NODE_EXTRA_CA_CERTS: □ yes □ no)
Temporary changes made for this exercise?  □ none   □ yes: ____________________
Probe produced a JSON file?  □ yes (name: __________)   □ no (error text: __________)
Contact: ________________
```

---

## Appendix A — China-domestic OS stacks

The same probe and the same acceptance criteria are used for the China-domestic stacks. Only the
machine list differs:

| ID | Distribution | Architecture | Priority |
|---|---|---|---|
| E1 | Kylin V10 SP3 (麒麟) | x86_64 | Required |
| E2 | Kylin V10 SP3 (麒麟) | Kunpeng ARM64 | Required |
| E3 | UnionTech UOS 20 (统信) | x86_64 | Required |
| E4 | UnionTech UOS 20 (统信) | Kunpeng ARM64 | Recommended |
| E5 | openEuler 22.03 LTS | x86_64 | Recommended |
| E6 | openEuler 22.03 LTS | Kunpeng ARM64 | Recommended |
| E7 | Phytium (飞腾) / LoongArch (龙芯) | ARM64 / LoongArch | Optional |

If you operate any of these, the procedure, the pre-install list, and the hand-back instructions
are **identical** to §4–§6 — use the same script.

## Appendix B — probe self-test (verified on our side)

| Item | Status |
|---|---|
| Script | `xinchuang-probe.mjs` — single file, zero dependencies, ~400 lines |
| Self-test host | Windows 11 / x86_64 / Node v26.8.2 |
| Self-test result | `node:sqlite` usable with `journal_mode=wal`; HTTPS handshake 200; npm registry readable; JSON output parses cleanly |
| Aggregation tool | `xinchuang-merge.mjs` — merges multiple probe JSON files into one matrix table |
| Discipline | Any item the probe **cannot measure** is reported as `unknown` **with the reason**. No default is ever substituted — "could not measure" and "measured and passed" are kept strictly distinct. |

**Contact us:** ____________ (email / chat / phone)
