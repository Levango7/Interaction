# Prism 真实模型任务基准

- 生成时间：2026-12-29T06:18:48.398Z
- 基线 commit：c61dfa69d8573c140c5f1cc6d063e563a9377bd8
- 端点：integrate.api.nvidia.com
- 模型：`nvidia/nemotron-3.5-lightning-30b-a3b`；验证模型：`qwen/qwen4-35b-a3b`

失败类型口径：`step_limit`/`time_budget` = 预算饿死（文件可能已改对，属 harness 校准问题）；
`run_error` = 端点/工具/内核错误；`check_failed` = run 正常结束但判据不通过（模型能力失败）。

| 组 | 成功率 | 失败分类 | 平均步数 | 平均工具调用 | 平均审批 | 平均 input/output tokens | 平均耗时 ms |
|---|---|---|---|---|---|---|---|
| baseline | 14/15 (93%) | step_limit×1 | 5.2 | 4.6 | 0.1 | 7605 / 171 | 14107 |
| verifier | 14/15 (93%) | step_limit×1 | 5.3 | 4.7 | 0.1 | 7718 / 165 | 14639 |
| compression | 11/15 (73%) | step_limit×4 | 6.3 | 5.9 | 0.1 | 4270 / 177 | 18107 |

## 算力 ROI（每成功成本）

投入口径：全臂所有运行（**含失败**）的 token 与耗时都计入分子；分母是成功题数。
失败也烧算力，把失败花费摊到成功头上，避免「多失败几次再成功反而更便宜」的错觉。

| 组 | 成功/总 | 总 tokens | 每成功 tokens | 每成功耗时 ms | 失败耗算力占比 | 相对 baseline |
|---|---|---|---|---|---|---|
| baseline | 14/15 | 116640 | 8331 | 15115 | 5% | 1.00× |
| verifier | 14/15 | 118240 | 8446 | 15684 | 5% | 1.01× |
| compression | 11/15 | 66692 | 6063 | 24691 | 29% | 0.73× |

## 逐题结果

### baseline

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 3 | 2 | 9675/109 | 5692 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 9747/154 | 4765 |  |
| read-cron-null | PASS | pass | pass | 4 | 3 | 6600/356 | 8826 |  |
| edit-max-steps | PASS | pass | pass | 6 | 5 | 10188/136 | 10738 |  |
| edit-timeout | PASS | pass | pass | 8 | 7 | 10608/136 | 26110 |  |
| edit-context-messages | PASS | pass | pass | 4 | 3 | 10042/142 | 6907 |  |
| edit-two-defaults | PASS | pass | pass | 5 | 4 | 10444/162 | 12350 |  |
| create-doc | PASS | pass | pass | 5 | 3 | 4039/86 | 13529 |  |
| move-doc | PASS | pass | pass | 6 | 5 | 4110/76 | 8066 |  |
| delete-doc | PASS | pass | pass | 4 | 3 | 3929/44 | 5445 |  |
| search-state-tool | PASS | pass | pass | 2 | 1 | 3789/32 | 4995 |  |
| read-kernel-max-run | PASS | pass | pass | 4 | 3 | 14952/257 | 7031 |  |
| debug-duration | PASS | pass | pass | 5 | 6 | 4796/363 | 38632 |  |
| debug-slugify | FAIL | step_limit | pass | 10 | 12 | 5643/293 | 33437 | step limit reached |
| debug-initials | PASS | pass | pass | 8 | 9 | 5514/218 | 25082 |  |

### verifier

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 4 | 3 | 9746/109 | 5560 |  |
| read-default-model | PASS | pass | pass | 4 | 3 | 9746/147 | 5904 |  |
| read-cron-null | PASS | pass | pass | 4 | 3 | 6600/256 | 11469 |  |
| edit-max-steps | PASS | pass | pass | 8 | 7 | 10864/119 | 14802 |  |
| edit-timeout | PASS | pass | pass | 6 | 5 | 10425/115 | 10905 |  |
| edit-context-messages | PASS | pass | pass | 4 | 3 | 10030/161 | 11395 |  |
| edit-two-defaults | PASS | pass | pass | 5 | 4 | 10442/162 | 12560 |  |
| create-doc | PASS | pass | pass | 4 | 3 | 3947/77 | 6828 |  |
| move-doc | PASS | pass | pass | 6 | 5 | 4119/75 | 17993 |  |
| delete-doc | PASS | pass | pass | 4 | 3 | 3928/45 | 5132 |  |
| search-state-tool | PASS | pass | pass | 4 | 3 | 4844/109 | 8447 |  |
| read-kernel-max-run | PASS | pass | pass | 4 | 3 | 14953/183 | 23843 |  |
| debug-duration | PASS | pass | pass | 5 | 6 | 4817/315 | 18994 |  |
| debug-slugify | FAIL | step_limit | pass | 10 | 12 | 5505/348 | 34978 | step limit reached |
| debug-initials | PASS | pass | pass | 7 | 8 | 5801/252 | 30772 |  |

### compression

| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | pass | 4 | 3 | 3989/60 | 4450 |  |
| read-default-model | PASS | pass | pass | 5 | 4 | 4012/45 | 4841 |  |
| read-cron-null | FAIL | step_limit | fail | 10 | 10 | 5267/172 | 27120 | step limit reached |
| edit-max-steps | FAIL | step_limit | fail | 10 | 10 | 4185/105 | 13075 | step limit reached |
| edit-timeout | PASS | pass | pass | 5 | 4 | 4200/108 | 9891 |  |
| edit-context-messages | PASS | pass | pass | 5 | 4 | 4192/134 | 11287 |  |
| edit-two-defaults | FAIL | step_limit | fail | 10 | 10 | 4340/209 | 18756 | step limit reached |
| create-doc | PASS | pass | pass | 5 | 3 | 4006/85 | 7872 |  |
| move-doc | PASS | pass | pass | 5 | 4 | 4010/232 | 8892 |  |
| delete-doc | PASS | pass | pass | 5 | 4 | 4267/43 | 7152 |  |
| search-state-tool | PASS | pass | pass | 2 | 1 | 3790/49 | 12067 |  |
| read-kernel-max-run | PASS | pass | pass | 5 | 4 | 4228/85 | 6721 |  |
| debug-duration | PASS | pass | pass | 8 | 9 | 4477/208 | 21012 |  |
| debug-slugify | FAIL | step_limit | pass | 10 | 12 | 4387/678 | 101919 | step limit reached |
| debug-initials | PASS | pass | pass | 5 | 6 | 4693/436 | 16549 |  |

