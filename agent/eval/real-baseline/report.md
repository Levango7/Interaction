# Prism 真实模型任务基准

- 生成时间：2026-12-28T20:13:47.073Z
- 基线 commit：37ece18f7b71c345133cbcfd6b26b79c79fb464a
- 端点：integrate.api.nvidia.com
- 模型：`nvidia/nemotron-3.5-lightning-30b-a3b`；验证模型：`qwen/qwen4-35b-a3b`

失败类型口径：`step_limit`/`time_budget` = 预算饿死（文件可能已改对，属 harness 校准问题）；
`run_error` = 端点/工具/内核错误；`check_failed` = run 正常结束但判据不通过（模型能力失败）。

| 组 | 成功率 | 失败分类 | 平均步数 | 平均工具调用 | 平均审批 | 平均 input/output tokens | 平均耗时 ms |
|---|---|---|---|---|---|---|---|
| baseline | 12/12 (100%) | — | 4.5 | 3.4 | 0.1 | 8256 / 157 | 15476 |
| verifier | 12/12 (100%) | — | 4.3 | 3.3 | 0.1 | 8175 / 141 | 12927 |
| compression | 9/12 (75%) | step_limit×3 | 5.8 | 5.0 | 0.1 | 4070 / 128 | 14817 |

## 算力 ROI（每成功成本）

投入口径：全臂所有运行（**含失败**）的 token 与耗时都计入分子；分母是成功题数。
失败也烧算力，把失败花费摊到成功头上，避免「多失败几次再成功反而更便宜」的错觉。

| 组 | 成功/总 | 总 tokens | 每成功 tokens | 每成功耗时 ms | 失败耗算力占比 | 相对 baseline |
|---|---|---|---|---|---|---|
| baseline | 12/12 | 100957 | 8413 | 15476 | 0% | 1.00× |
| verifier | 12/12 | 99787 | 8316 | 12927 | 0% | 0.99× |
| compression | 9/12 | 50365 | 5596 | 19756 | 26% | 0.67× |

## 逐题结果

### baseline

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 2 | 1 | 9561/84 | 5708 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 9746/148 | 9025 |  |
| read-cron-null | PASS | pass | pass | 4 | 3 | 6600/467 | 21708 |  |
| edit-max-steps | PASS | pass | pass | 4 | 3 | 10009/138 | 9056 |  |
| edit-timeout | PASS | pass | pass | 8 | 7 | 10608/134 | 16618 |  |
| edit-context-messages | PASS | pass | pass | 5 | 4 | 10310/199 | 21732 |  |
| edit-two-defaults | PASS | pass | pass | 5 | 4 | 10442/182 | 14980 |  |
| create-doc | PASS | pass | pass | 5 | 3 | 4038/58 | 28897 |  |
| move-doc | PASS | pass | pass | 6 | 5 | 4112/76 | 17759 |  |
| delete-doc | PASS | pass | pass | 3 | 2 | 3844/44 | 3571 |  |
| search-state-tool | PASS | pass | pass | 4 | 3 | 4844/91 | 7446 |  |
| read-kernel-max-run | PASS | pass | pass | 4 | 3 | 14956/266 | 29209 |  |

### verifier

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 2 | 1 | 9562/83 | 5355 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 9746/154 | 7120 |  |
| read-cron-null | PASS | pass | pass | 4 | 3 | 6599/221 | 11756 |  |
| edit-max-steps | PASS | pass | pass | 6 | 5 | 10187/128 | 32118 |  |
| edit-timeout | PASS | pass | pass | 8 | 7 | 11095/117 | 19749 |  |
| edit-context-messages | PASS | pass | pass | 4 | 3 | 10042/144 | 15642 |  |
| edit-two-defaults | PASS | pass | pass | 5 | 4 | 10443/169 | 23468 |  |
| create-doc | PASS | pass | pass | 4 | 3 | 3946/94 | 11017 |  |
| move-doc | PASS | pass | pass | 6 | 5 | 4119/98 | 9310 |  |
| delete-doc | PASS | pass | pass | 3 | 2 | 3842/47 | 8335 |  |
| search-state-tool | PASS | pass | pass | 1 | 0 | 3562/189 | 3401 |  |
| read-kernel-max-run | PASS | pass | pass | 4 | 3 | 14955/245 | 7857 |  |

### compression

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 4 | 3 | 3986/60 | 7788 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 3991/63 | 4869 |  |
| read-cron-null | FAIL | step_limit | pass | 10 | 10 | 4079/73 | 44130 | step limit reached |
| edit-max-steps | FAIL | step_limit | fail | 10 | 10 | 4206/104 | 15182 | step limit reached |
| edit-timeout | PASS | pass | pass | 8 | 7 | 4361/182 | 23328 |  |
| edit-context-messages | PASS | pass | pass | 5 | 4 | 4194/124 | 15960 |  |
| edit-two-defaults | FAIL | step_limit | fail | 10 | 10 | 4363/185 | 19179 | step limit reached |
| create-doc | PASS | pass | pass | 5 | 3 | 4004/105 | 15919 |  |
| move-doc | PASS | pass | pass | 5 | 4 | 4010/195 | 9236 |  |
| delete-doc | PASS | pass | pass | 3 | 2 | 3842/48 | 4851 |  |
| search-state-tool | PASS | pass | pass | 1 | 0 | 3562/191 | 3463 |  |
| read-kernel-max-run | PASS | pass | pass | 5 | 4 | 4237/200 | 13896 |  |

