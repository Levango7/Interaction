# Prism 真实模型任务基准

- 生成时间：2026-12-20T16:28:19.490Z
- 端点：integrate.api.nvidia.com
- 模型：`nvidia/nemotron-3.5-lightning-30b-a3b`；验证模型：`qwen/qwen4-35b-a3b`
- 成功口径：文件/回答判据通过 **且** run 正常结束（finalStatus=idle）；步数上限/时间预算失败不算成功。

| 组 | 成功率 | 平均步数 | 平均工具调用 | 平均审批 | 平均 input/output tokens | 平均耗时 ms |
|---|---|---|---|---|---|---|
| baseline | 12/12 (100%) | 4.4 | 3.4 | 0.1 | 7678 / 159 | 17334 |
| verifier | 12/12 (100%) | 4.3 | 3.2 | 0.1 | 7626 / 113 | 9285 |
| compression | 8/12 (67%) | 6.2 | 5.4 | 0.1 | 5744 / 563 | 26808 |

## 逐题结果

### baseline

| 题目 | 结果 | 判据 | 终态 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | idle | 3 | 2 | 8007/105 | 6326 |  |
| read-default-model | PASS | pass | idle | 4 | 3 | 8099/247 | 8637 |  |
| read-cron-null | PASS | pass | idle | 4 | 3 | 6578/287 | 88229 |  |
| edit-max-steps | PASS | pass | idle | 6 | 5 | 8547/137 | 10933 |  |
| edit-timeout | PASS | pass | idle | 4 | 3 | 8416/141 | 10149 |  |
| edit-context-messages | PASS | pass | idle | 4 | 3 | 8394/116 | 10957 |  |
| edit-two-defaults | PASS | pass | idle | 5 | 4 | 8793/222 | 13897 |  |
| create-doc | PASS | pass | idle | 5 | 4 | 4061/95 | 8591 |  |
| move-doc | PASS | pass | idle | 6 | 5 | 4089/122 | 16696 |  |
| delete-doc | PASS | pass | idle | 4 | 3 | 4052/48 | 12020 |  |
| search-state-tool | PASS | pass | idle | 4 | 3 | 4822/93 | 14073 |  |
| read-kernel-max-run | PASS | pass | idle | 4 | 3 | 18277/297 | 7503 |  |

### verifier

| 题目 | 结果 | 判据 | 终态 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | idle | 3 | 2 | 8029/104 | 5484 |  |
| read-default-model | PASS | pass | idle | 3 | 2 | 8009/130 | 5720 |  |
| read-cron-null | PASS | pass | idle | 5 | 4 | 7095/44 | 14017 |  |
| edit-max-steps | PASS | pass | idle | 4 | 3 | 8359/151 | 8467 |  |
| edit-timeout | PASS | pass | idle | 6 | 5 | 8611/88 | 11996 |  |
| edit-context-messages | PASS | pass | idle | 5 | 4 | 8683/181 | 13305 |  |
| edit-two-defaults | PASS | pass | idle | 5 | 4 | 8798/162 | 14444 |  |
| create-doc | PASS | pass | idle | 5 | 3 | 4023/58 | 11489 |  |
| move-doc | PASS | pass | idle | 6 | 5 | 4099/132 | 12235 |  |
| delete-doc | PASS | pass | idle | 3 | 2 | 3759/37 | 3313 |  |
| search-state-tool | PASS | pass | idle | 2 | 1 | 3766/53 | 3932 |  |
| read-kernel-max-run | PASS | pass | idle | 4 | 3 | 18282/213 | 7023 |  |

### compression

| 题目 | 结果 | 判据 | 终态 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |
|---|---|---|---|---|---|---|---|---|
| read-max-steps | PASS | pass | idle | 4 | 3 | 8067/84 | 6381 |  |
| read-default-model | PASS | pass | idle | 4 | 3 | 8072/124 | 7987 |  |
| read-cron-null | PASS | pass | idle | 7 | 6 | 4383/101 | 19243 |  |
| edit-max-steps | FAIL | pass | failed | 10 | 10 | 4162/64 | 76577 | step limit reached |
| edit-timeout | FAIL | pass | failed | 10 | 10 | 8197/246 | 24207 | step limit reached |
| edit-context-messages | FAIL | pass | failed | 10 | 10 | 8206/257 | 21038 | step limit reached |
| edit-two-defaults | FAIL | pass | failed | 8 | 7 | 8269/5432 | 122703 | run time budget exceeded |
| create-doc | PASS | pass | idle | 4 | 3 | 3939/85 | 14152 |  |
| move-doc | PASS | pass | idle | 7 | 6 | 3954/117 | 12312 |  |
| delete-doc | PASS | pass | idle | 4 | 3 | 3828/37 | 5686 |  |
| search-state-tool | PASS | pass | idle | 1 | 0 | 3541/177 | 2596 |  |
| read-kernel-max-run | PASS | pass | idle | 5 | 4 | 4315/27 | 8817 |  |

