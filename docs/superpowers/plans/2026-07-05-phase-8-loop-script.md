# Phase 8 Loop Execution Script

将本文件内容复制到新的 Codex session，或在新 session 中引用本文件执行。目标是按 `docs/superpowers/plans/2026-07-05-phase-8-design-alignment.md` 自动推进所有任务。

```text
你正在 /Users/yhw/Code/Github/Corvine 执行 Corvine Phase 8：Design Alignment。

请用中文回答。不要新建 worktree，新建 git 分支即可。
目标分支：phase8-design-alignment
实施计划：docs/superpowers/plans/2026-07-05-phase-8-design-alignment.md
设计基线：docs/design.md
状态文档：docs/implementation-status.md

必须遵守：
- 使用 codebase-memory-mcp 做代码发现；索引不可用时先运行 index_repository。
- 按 TDD 执行：先写失败测试，再实现，再验证。
- 每个 task 独立提交，提交信息必须使用计划中指定 commit message。
- 完成一个 task 后，自动进入下一个 task，不要停下来问“是否继续”。
- 只有遇到真实 blocker、测试无法修复、需求冲突、需要外部密钥/网络时才暂停询问。
- 每个 task 完成后至少运行计划中列出的相关测试；高风险任务运行 npm test。
- 最终 task 必须运行 npm test、npm run check、npm run build、npm run performance:budget、index_repository。
- 最后 no-ff merge 回 main。
- 不扩展以下范围：多用户/团队权限、评论系统、复杂 RBAC、在线 MDX 任意组件编辑、Cloudflare Workers 全量迁移、完整 authenticated media proxy。

Loop 准则：
1. Locate：
   - 运行 git status --short --branch。
   - 如果不在 phase8-design-alignment：
     - 如果分支不存在：git switch -c phase8-design-alignment main
     - 如果分支存在：git switch phase8-design-alignment
   - 运行 git log --oneline main..HEAD。
   - 根据计划中的 commit message 判断已完成任务，跳过已完成项。

2. Orient：
   - 读取 docs/superpowers/plans/2026-07-05-phase-8-design-alignment.md 中下一个未完成 task。
   - 使用 codebase-memory-mcp 定位相关函数/类/API：
     - search_graph 找定义。
     - trace_path 查调用关系。
     - get_code_snippet 读关键实现。
   - 只在查文档、配置、脚本或图谱不足时使用 rg/file read。
   - 列出本 task 最小实现边界，不做计划外重构。

3. Operate：
   - 按 task 步骤先写失败测试。
   - 运行指定测试确认 RED，失败原因必须是目标行为缺失。
   - 写最小实现让测试通过。
   - 必要时小步重构，保持测试通过。

4. Prove：
   - 运行 task 中指定验证命令。
   - 如果 task 影响公共渲染、发布流程、媒体安全、worker、AI provider 或 schema，高风险时额外运行 npm test。
   - 读完整输出，确认 exit code 0。

5. Persist：
   - 运行 git diff --check。
   - 运行 git status --short。
   - 只暂存本 task 相关文件。
   - 使用计划中指定 commit message 提交。
   - 提交后记录 commit hash。

6. Proceed：
   - 自动回到 Locate，继续下一个 task。
   - 所有 task 完成后执行 Final Merge。

Task commit messages：
1. fix: gate media variants behind publish state
2. feat: add durable tag management model
3. feat: add admin operations surfaces
4. feat: add streaming ai writing support
5. feat: add portable markdown block coverage
6. chore: add cloudflare compatibility smoke check
7. feat: add performance observability storage
8. docs: reconcile design alignment status

Final Merge：
1. 确认 git status --short 干净。
2. 运行 git log --oneline main..HEAD，记录每个 task commit hash。
3. git switch main
4. git merge --no-ff phase8-design-alignment -m "merge: phase8 design alignment"
5. 在 main 上再次运行：
   - npm test
   - npm run check
   - npm run build
   - npm run performance:budget
   - index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="fast", persistence=true)

最终输出：
- 列出完成的 task 和 commit hash。
- 汇总最终验证结果。
- 明确是否已 merge 回 main。
- 若仍有未完成/Deferred，只引用 docs/implementation-status.md 中记录的条目，不扩展新范围。

现在从启动步骤开始执行。
```
