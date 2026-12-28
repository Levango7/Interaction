# Prism 真实模型任务基准

- 生成时间：2026-12-28T15:39:31.505Z
- 基线 commit：18750f981e134f8adf4bd14687f35d9af723c5c9
- 端点：integrate.api.nvidia.com
- 模型：`nvidia/nemotron-3.5-lightning-30b-a3b`；验证模型：`qwen/qwen4-35b-a3b`

失败类型口径：`step_limit`/`time_budget` = 预算饿死（文件可能已改对，属 harness 校准问题）；
`run_error` = 端点/工具/内核错误；`check_failed` = run 正常结束但判据不通过（模型能力失败）。

| 组 | 成功率 | 失败分类 | 平均步数 | 平均工具调用 | 平均审批 | 平均 input/output tokens | 平均耗时 ms |
|---|---|---|---|---|---|---|---|
| baseline | 12/12 (100%) | — | 4.3 | 3.3 | 0.1 | 8229 / 122 | 18612 |
| verifier | 12/12 (100%) | — | 4.6 | 3.6 | 0.1 | 8230 / 135 | 23536 |
| compression | 10/12 (83%) | step_limit×2 | 5.8 | 5.0 | 0.1 | 4290 / 107 | 25113 |

## 逐题结果

### baseline

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 3 | 2 | 9655/108 | 8591 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 9747/154 | 9387 |  |
| read-cron-null | PASS | pass | pass | 4 | 3 | 7010/48 | 21420 |  |
| edit-max-steps | PASS | pass | pass | 6 | 5 | 10193/122 | 23314 |  |
| edit-timeout | PASS | pass | pass | 8 | 7 | 11084/147 | 35968 |  |
| edit-context-messages | PASS | pass | pass | 4 | 3 | 10039/152 | 10924 |  |
| edit-two-defaults | PASS | pass | pass | 5 | 4 | 10444/165 | 40179 |  |
| create-doc | PASS | pass | pass | 4 | 3 | 3946/77 | 13951 |  |
| move-doc | PASS | pass | pass | 5 | 4 | 4039/158 | 19754 |  |
| delete-doc | PASS | pass | pass | 3 | 2 | 3842/51 | 5741 |  |
| search-state-tool | PASS | pass | pass | 2 | 1 | 3790/33 | 6626 |  |
| read-kernel-max-run | PASS | pass | pass | 4 | 3 | 14955/243 | 27489 |  |

### verifier

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 4 | 3 | 9746/83 | 32515 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 9747/147 | 11521 |  |
| read-cron-null | PASS | pass | pass | 2 | 1 | 6415/230 | 23968 |  |
| edit-max-steps | PASS | pass | pass | 8 | 7 | 10870/116 | 25602 |  |
| edit-timeout | PASS | pass | pass | 8 | 7 | 10614/142 | 35527 |  |
| edit-context-messages | PASS | pass | pass | 4 | 3 | 10034/136 | 20801 |  |
| edit-two-defaults | PASS | pass | pass | 5 | 4 | 10442/182 | 44159 |  |
| create-doc | PASS | pass | pass | 4 | 3 | 3952/76 | 10886 |  |
| move-doc | PASS | pass | pass | 6 | 5 | 4268/136 | 25103 |  |
| delete-doc | PASS | pass | pass | 4 | 3 | 3931/42 | 22232 |  |
| search-state-tool | PASS | pass | pass | 2 | 1 | 3790/33 | 9455 |  |
| read-kernel-max-run | PASS | pass | pass | 4 | 3 | 14952/296 | 20663 |  |

### compression

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 4 | 3 | 3987/60 | 6228 |  |
| read-default-model | PASS | pass | pass | 5 | 4 | 4013/45 | 9885 |  |
| read-cron-null | FAIL | step_limit | fail | 10 | 10 | 5281/88 | 107892 | step limit reached |
| edit-max-steps | PASS | pass | pass | 8 | 7 | 4342/115 | 20449 |  |
| edit-timeout | PASS | pass | pass | 5 | 4 | 4205/121 | 10162 |  |
| edit-context-messages | PASS | pass | pass | 5 | 4 | 4190/116 | 15481 |  |
| edit-two-defaults | FAIL | step_limit | fail | 10 | 10 | 4340/211 | 29239 | step limit reached |
| create-doc | PASS | pass | pass | 4 | 3 | 3946/58 | 10796 |  |
| move-doc | PASS | pass | pass | 5 | 4 | 4000/218 | 27375 |  |
| delete-doc | PASS | pass | pass | 4 | 3 | 3928/45 | 9980 |  |
| search-state-tool | PASS | pass | pass | 5 | 4 | 5017/116 | 24112 |  |
| read-kernel-max-run | PASS | pass | pass | 5 | 4 | 4231/89 | 29754 |  |

