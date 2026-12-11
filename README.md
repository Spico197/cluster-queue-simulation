# GPU 集群碎卡与排队模拟器 (GPU Cluster Fragmentation & Queue Simulator)

一个基于浏览器离散事件仿真（Discrete-Event Simulation）的交互式 **GPU 集群碎卡与排队分析工具**。用于直观观测 **碎卡任务（< 8 卡）** 在 $N \times 8$ 卡集群中造成的节点碎片化、受阻空卡浪费、整机/多机大模型训练任务预期等待时间变化，以及不同放置策略、队列调度策略和双队列分区隔离的效果对比。

🌐 **在线体验（GitHub Pages）**：https://spico197.github.io/cluster-queue-simulation/

---

## 核心功能

### 1. 8 档多滑块任务比例调节条（0.1% 精细精度）
- 在单条宽滑动条上直接拖动分割手柄，或通过下方卡片微调 **碎卡（<8卡）、8卡、16卡、32卡、64卡、128卡、256卡、512卡** 共 8 类规格的占比（内部以千分比精确守恒，总和恒为 100.0%）。
- 支持两种比例口径实时切换并自动互算：
  - **按任务数量占比（默认）**：默认配比参考上海 AI Lab Acme（NSDI '24）真实生产轨迹（`<8卡 70.0%`、`8卡 22.0%`、`16~512卡 8.0%`）。
  - **按算力（卡·时）占比**：直接按 GPU-Hours 权重分配各规格任务。

### 2. 任务运行时长分布配置（截断对数正态重尾模型）
- 参考工业级集群轨迹（Alibaba PAI / SenseTime Helios / Shanghai AI Lab Acme），采用 **截断对数正态分布（Truncated Log-Normal）** 建模跨数量级的任务时长，并支持实时预览 8 条概率密度曲线（对数时间轴）。
- 可调参数：
  - **单任务最长运行上限 ($T_{\max}$)**：1 天 ～ 30 天（**默认 ≤ 7 天**），严格保证采样时长不超上限。
  - **长尾离散度 ($\sigma$)**：`0.20`（集中类正态） ～ `1.60`（极重长尾，默认 `0.95`）。
  - **各卡量中位时长独立调节**：8 条对数刻度滑块，自动按截断解析均值反算到达率以保持目标负载 $\rho$ 恒定。
  - 内置 4 套预设：`真实集群重尾（默认）`、`碎卡长驻（Notebook/推理 12h）`、`短周期评测/微调`、`长周期预训练`。

### 3. 调度策略、双队列物理隔离与潮汐波动
- **集群规模与负载**：支持 `64 / 96 / 128 / 192 / 256 / 384` 台 8 卡节点（512 ～ 3072 张 GPU），目标任务负载 $\rho$ 可拉至 **40% ～ 200%**。
- **碎卡放置策略**：
  - `紧凑装箱 (Bin-Pack / MostAllocated，默认)` —— 优先复用已碎片化节点
  - `随机放置 (Random)`
  - `分散均衡 (Spread / LeastAllocated)` —— K8s 默认策略，最易制造碎片
- **队列调度策略**：
  - `FIFO + 宽松回填 (Backfill，默认)` —— 空闲卡允许小任务回填执行，高负载下可观察大模型饥饿效应
  - `EASY 排空预留 (Reservation)` —— Slurm 标准回填策略，防大任务饥饿
  - `严格 FIFO` —— 队头阻塞显著
- **双队列分区隔离（默认关闭）**：可将任意规格任务拆入 **队列 A** 与 **队列 B** 两个独立节点池，自由拖动节点配比或一键「按算力自动配比」，直观对比「隔离碎片」与「池化损耗」权衡。
- **到达潮汐波动（默认关闭）**：支持独立开启 **昼夜潮汐**（凌晨 0.58× ～ 下午 1.42×）与 **工作日潮汐**（周一～周五 1.10×～1.22×，周末 ~0.60×），采用 Lewis-Shedler 精确非齐次泊松（NHPP）抽样。

### 4. 集群碎卡全景分布与实时监控分析
- **节点 GPU 卡槽热力图**：展示每台节点内部 8 张卡的实时占用情况；橙色边框标识碎卡污染节点，斜纹卡槽标识无法分配给 ≥8 卡任务的 **受阻空卡**；支持 **碎卡透视模式（X-Ray）**、**按碎卡状态归类** 与节点悬停明细检查。
- **基线 A/B 对比**：一键记录当前稳态指标为基线，切换策略或调整碎卡比例后直接展示相对增幅标签。
- **浅色 / 深色外观**：默认 **跟随系统**（`prefers-color-scheme`），支持右上角手动切换。

### 5. 数据导出（便于 Python / Pandas / Excel 离线分析）
点击控制栏 **「导出数据」** 可导出三类数据文件（CSV 均带 UTF-8 BOM，Excel 直接打开不乱码）：
- **完整实验报告（JSON）**：包含完整参数配置、汇总 KPI、双队列分区指标、分档等待统计、基线对比与全部时间序列。
- **时间序列走势（CSV）**：含模拟时间、GPU 利用率、受阻空卡率、污染节点率、各类任务预期等待时间、排队长度与瞬时负载。
- **任务明细日志（CSV）**：记录逐任务的 `job_id, category, gpus, nodes_required, partition, status, arrival_time_min, start_time_min, end_time_min, wait_time_min, duration_min`（最多保留最近 20,000 条已完成 + 当前运行/排队任务），可直接用于绘制等待时间 CDF / 分位数分布。

---

## 调度与数学模型说明

1. **资源约束（Gang Scheduling）**：
   - `8 / 16 / 32 / 64 / 128 / 256 / 512` 卡任务需占用 $\lceil g/8 \rceil$ 台**完全空闲的 8 卡整机节点**；
   - `碎卡 (<8卡)` 任务（1 / 2 / 4 / 6 卡）可分配到任意单机剩余空闲卡数 $\ge g$ 的节点上；节点一旦被碎卡占用部分卡，该节点剩余空闲卡即成为 **受阻空卡（Stranded GPUs）**。
2. **截断对数正态解析均值**：
   对任意中位时长 $m$、离散度 $\sigma$ 与截断区间 $[T_{\min}, T_{\max}]$，令 $\mu = \ln m, a = \ln T_{\min}, b = \ln T_{\max}$，其精确解析均值为：
   $$E[D] = \exp\left(\mu + \frac{\sigma^2}{2}\right)\cdot\frac{\Phi\left(\frac{b-\mu}{\sigma}-\sigma\right)-\Phi\left(\frac{a-\mu}{\sigma}-\sigma\right)}{\Phi\left(\frac{b-\mu}{\sigma}\right)-\Phi\left(\frac{a-\mu}{\sigma}\right)}$$
   到达率 $\lambda_i$ 根据 $E[D_i]$ 与目标负载 $\rho$ 精确校准，确保统计无偏。
3. **时间潮汐非齐次泊松过程（NHPP）**：
   采用 Lewis-Shedler 稀释法（Thinning），以上界速率 $\lambda_{\max} = \lambda_{\text{base}} \cdot M_{\max}$ 生成候选事件并以概率 $M(t)/M_{\max}$ 接受，严格保证潮汐波动下整天/整周均值仍等于 $\rho$。

---

## 参考工业研究

- **Acme (USENIX NSDI '24)** — Qinghao Hu et al., *Characterization of Large Language Model Development in the Datacenter* ([arXiv:2403.07648](https://arxiv.org/abs/2403.07648), [AcmeTrace](https://github.com/InternLM/AcmeTrace))
- **Alibaba PAI FGD (USENIX ATC '23)** — Qizhen Weng et al., *Beware of Fragmentation: Scheduling GPU-Sharing Workloads with Fragmentation Gradient Descent*
- **SenseTime Helios (SC '21)** — Qinghao Hu et al., *Characterization and Prediction of Deep Learning Workloads in Large-Scale GPU Datacenters*
- **Microsoft Philly (USENIX ATC '19)** — Myeongjae Jeon et al., *Analysis of Large-Scale Multi-Tenant GPU Clusters for DNN Training Workloads*

---

## 本地开发与部署

```bash
# 安装依赖
npm install

# 启动本地开发服务器
npm run dev

# 类型检查与生产构建
npm run build

# 预览生产构建产物
npm run preview
```

### GitHub Pages 自动部署
仓库已配置 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)，每次推送至 `main` 分支都会自动构建并发布到 GitHub Pages。
