# 花朵单轮求解基准

在包含提交 `69d41856` 的仓库根目录使用 Node.js 24 运行。脚本用 `git show` 读取原版模块，在同一进程中交替调用原版和工作树。无需切换分支或导入外部样本。

```sh
# 仅替换 flowerHybrid、flowerYield，逐个深比较 QUICK 与 DEEP 的完整返回值
node client/benchmarks/flowerQuality.mjs --score

# 先看典型输入和混合参数，再单独测试逐色下限
node client/benchmarks/flowerQuality.mjs demo holdout
node client/benchmarks/flowerQuality.mjs holdout --protect
node client/benchmarks/flowerQuality.mjs holdout --protect-quick --json

# 测短预算，逐行输出 JSON，最后一行包含运行参数和汇总
node client/benchmarks/flowerQuality.mjs stress fresh --seconds 1 --json

# 不指定分组时运行全部样本。可在独立进程分别传 --shard 1/2 和 --shard 2/2
node client/benchmarks/flowerQuality.mjs
```

| 分组 | 数量 | 范围 |
| --- | ---: | --- |
| `verify`、`demo`、`trial` | 4、4、16 | 退火回退反例、常用示例、8 条单独试算路线的两种目标 |
| `holdout` | 168 | 84 个连通配方组合的随机地形、库存、成功率与优先级，固定种子 |
| `exact`、`matrix` | 136、504 | 小田与障碍、48 条默认配方及连通组合的六种环境 |
| `dimensions`、`stress` | 52、28 | 不限空间的库存比例、大田与扩展画布、极端求解层参数 |
| `sweep` | 582 | 7×7 与 8×6 内单个障碍逐格移动，覆盖两种目标与三种用量模式 |
| `fresh` | 19 | 新种子、15 格与 260 格阈值、32×32、零库存、缺配方等 |

前五行共 1,494 组历史回归。样本有意覆盖边界，含超出看板范围的求解层输入。组名沿用历史分组，已参与调优的输入不作盲测。

默认比较当前输入的原版完整 DEEP 与限时优化结果，每次上限 5 秒，`--seconds` 可选 1～30 的整数。用 `--protect` 时，取原版 DEEP 的每种目标色解析期望作为对应下限。出现硬约束或评分校验错误时，脚本打印组名和组内下标并以非零状态退出。若预算短到无法取得完整 DEEP，检查是否保留 QUICK，单独计入 `noBaseline`。缺配方与库存不足也计入此列。

### 从 QUICK 预览保留当前期望

`--protect-quick` 模拟在点击深度优化前，为每种有产出的目标色设置当前期望下限。与界面一致，使用未四舍五入的解析值。主目标及逐色期望与 QUICK 比较，串色、受阻、孤株、可摆放尺寸和逐色判定仍以原版完整 DEEP 为保护条件。该选项与 `--score`、`--protect` 互斥。

- `feasible` 是满足全部约束的组数，只有这些结果计入 `up/same/down`。`optimal` 是其中已证明主目标最优的组数。
- `unmet` 是取得完整 DEEP 后仍未找到符合所有约束的方案的组数。其中 `infeasible` 表示已有不可行证明，其他组仅代表本轮未找到。`unmet` 和 `noBaseline` 均须原样保留 QUICK。
- `--json` 中的 `before` 和 `delta` 以 QUICK 为参照，`deep` 和 `deltaDeep` 记录原版 DEEP 及相对它的变化。原版 DEEP 可能违反本次下限，`belowDeep` 单独列出主目标低于该参考值的可行结果数。回退时不输出两项差值。

### 通用统计

- `up/same/down` 按各自选定的主目标计数，比较容差为 10⁻⁶。`yieldDown` 统计总期望下降，`mixedDown` 统计多目标中至少一个花色期望下降。分色与总量均来自原版展示端的解析计算。分布采样数降至 64，基准不解读抽样分布。
- `oldMs` 是原版 DEEP 耗时，`first` 为首次收到可用检查点的耗时，`ms` 为本次优化总耗时。均用毫秒，P50、P95 取向上取整的分位次序。时长不含 QUICK、Worker 通信、渲染及基准自身的独立复算。
- `--json` 输出每组从 0 开始的下标、前后判定与期望、按 `targetColors` 顺序对应的分色数据、限制项、完成批次与耗时。并行度和机器负载会影响限时内实际完成的批次。比较耗时时请固定设备、并行度和分组顺序。
