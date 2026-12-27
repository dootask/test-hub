# 测试与用例管理

专为产研测试团队打造，用清晰的分层目录管理测试用例，围绕发版建立测试计划，发现缺陷一键提单至 DooTask。

<!-- github-only-start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/preview_dark.png">
  <img alt="测试与用例管理界面预览" src="docs/preview.png">
</picture>
<!-- github-only-end -->

## 核心功能

- **模块化测试用例库**：按产品模块分树形目录管理用例，支持前置条件、操作步骤、预期结果与优先级标识。
- **发版测试计划与批量执行**：按版本挑选关联用例生成测试计划，测试人员逐条标记通过、失败或阻塞，进度实时汇总。
- **失败用例一键提缺陷任务**：测试不通过时直接一键创建 DooTask 缺陷任务并带入复现步骤，研发测试无缝衔接。
- **批量导入与导出**：支持通过 Excel 模板批量导入已有测试用例，也可随时导出测试报告留档。
- **质量通过率看板**：直观呈现各发版计划的通过率、缺陷分布与待测余量，辅助发版质量把关。

## 适用场景

- QA 测试团队：沉淀回归测试用例资产，规范每次发版前的冒烟与回归验收
- 产品经理：在上线前直观查看功能验收通过率与阻塞问题
- 研发团队：直接从关联任务收到清晰复现步骤，缩短 Bug 修复周期

## 快速上手

1. 在「用例库」中建立产品模块目录，录入或导入核心测试用例。
2. 发版前新建「测试计划」，勾选本次需要回归的用例并分配执行人。
3. 逐条标记执行结果，遇到不通过项点击「转缺陷任务」直派研发跟进。

<!-- github-only-start -->
---

## 关于 DooTask

本插件为开源项目协作与即时通讯平台 **[DooTask](https://github.com/kuaifan/dootask)** 的官方生态应用，安装 DooTask 后即可在应用商店一键启用。

- 主程序源码：[https://github.com/kuaifan/dootask](https://github.com/kuaifan/dootask)
- 官方网站：[https://www.dootask.com](https://www.dootask.com)
<!-- github-only-end -->
