# 数据库迁移安全与恢复手册（Migration Safety & Recovery Runbook）

本手册是**存量生产库 / demo 库升级数据库**的唯一操作规范。`supabase/migrations/` 下的文件**不是全部幂等**：
历史文档里写的“迁移幂等、可重复跑”只对**全新空库首次按序建库**基本成立；对**已有数据的存量库**，
盲目重放全部 SQL（或直接 `db push --include-all`）会**清空公开徽章表、撞约束报错、或因部分失败留下无主键表**。

迁移的权威记录是 Supabase 的 `supabase_migrations.schema_migrations`（下称 **ledger**）。升级的本质是：
**只执行「`supabase/migrations/` 文件版本」减去「ledger 已记录版本」的差集，并且只执行每个文件一次。**

> 优先级与权限边界：本手册服从 `AGENTS.md` 与 `docs/requirements.md`。删除数据、恢复备份、重放可能丢徽章的
> 迁移、执行 `migration repair` 等**不可逆或写历史的运维操作，必须先获得操作者明确放行**。Agent 不得自行执行。
> 脚本与测试一律使用伪造密码/示例 ref（如 `abcdefghijklmnopqrst`），严禁在命令行、日志或聊天中泄露真实密码与密钥。

---

## §1 核心原则与迁移分类

### 1.1 五条铁律

1. **只跑集合差，绝不全量重放**：存量库只跑 ledger 未记录的增量文件；全新空库首次建库才从头按文件名升序执行。
2. **`20261113000000_token_public_badges_reset.sql` 在存量库严禁重放，也严禁靠 `--include-all` 带入**：
   第 13 行是无条件 `drop table if exists public.token_public_badges;`，会**清空全部徽章定义、令牌哈希与已吊销记录**，
   所有已分享出去的徽章 URL 立即失效（同一版本前缀 `20261113000001` 建的新模型不受影响，但新表数据指向被删的旧行）。
   该文件唯一合法自动执行的场景是**真正的全新空库首次 bootstrap**（且必须显式双确认 flag）。
3. **“DDL 带 `if exists`” ≠ 迁移可重入，更不等于数据幂等**：
   - `20261103000000`（`project_key` 进主键）的 `drop constraint token_usage_hourly_pkey` **没有 `if exists`**：
     若上一次在非原子环境跑到一半（已 drop 未 add），重跑直接报 `42704`（constraint does not exist），表处于**无主键**状态。
   - 带 `drop constraint if exists` 再 `add constraint` 的文件（`20261101`、`20261114000000`、`20261114000001`）在**结构语句**上可重入，
     但 `add constraint` 会校验全表存量数据——**数据违反新 CHECK 时报 `23514`**；`create unique index` 遇重复行时报 **`23505`**。
4. **一个迁移文件必须在单个事务中原子执行**：
   - 禁止把单个迁移文件拆成多段逐句复制执行（尤其 `20261103000000` 与 `20261113000000`）。
   - 推荐用 `psql --single-transaction -v ON_ERROR_STOP=1` 或 Supabase Dashboard SQL Editor **一次贴入完整单个文件并整批执行**（出错整批回滚），
     或满足 §2.4 严格前提后用 `supabase db push`（CLI 按单迁移事务执行并原子写 ledger）。
5. **先备份 / 预检 / 本地预演，再动生产；先代码回滚或前滚修复，不轻易回滚数据库**（详见 §6）。

### 1.2 `db push` 与 `--include-all` 的真实语义（基于 `supabase@3.4.0 --help` 核实）

| 命令 / Flag | 真实行为 | 风险与正确使用 |
| --- | --- | --- |
| `supabase migration list --remote=<ref>` | 并排打印本地迁移文件版本与远端 ledger `version` | 只读；用于发现“文件有、ledger 无”或“ledger 有、本地无”的不一致 |
| `supabase db push --remote=<ref> --dry-run` | 只打印将要应用的迁移文件名，**不执行** | 升级前必跑；若列表里出现任何**已上线过的历史文件**（尤其 `20261113000000`），立即停止 |
| `supabase db push --remote=<ref> --yes` | 执行未在 ledger 中的迁移并写入 `schema_migrations` | 默认按版本顺序应用；若本地存在早于远端最新版本的未记录文件，CLI 可能跳过或交互询问 out-of-order；必须先看 `--dry-run` 输出 |
| `supabase db push ... --include-all` | 把**所有不在 ledger 表里的迁移文件**全部纳入待执行列表（含乱序/历史文件） | **存量库高危禁区**：只要 `20261113000000` 漏记 ledger，它就会直接 DROP 徽章表 |
| `supabase db push ... --include-seed` / `--include-roles` | 顺带重放 seed 或角色 SQL | 生产库**不要加**，会覆盖/插入非预期数据或角色配置 |
| `supabase migration repair --remote=<ref> --status applied <ver...>` | **只写/改 ledger 记录**，不执行迁移 SQL、不验证 schema | 仅用于 ledger 与真实 schema 不一致时的人工对齐（§4），改前必须先核对 schema 效果确实存在 |
| `supabase migration repair --remote=<ref> --status reverted <ver...>` | 从 ledger 中移除/标记 reverted 该版本 | 下次 `db push` 会重新执行该文件！只有在确认文件**可安全执行**时才用（§4.3） |
| `supabase db query --read-only --file <f> --remote=<ref>` | 在只读事务中执行 SQL，托管目标免确认；只接受 SELECT/WITH/VALUES/TABLE/SHOW/EXPLAIN，**会拒绝含 `DO` 块的预检 SQL**（3.4.0/3.8.0 实测） | 仅用于纯 SELECT 的只读巡检；预检 SQL 走 §2.1 脚本（不带 `--read-only`，改传 `--yes`） |
| `--yes` 或 `SUPABASE_YES=1` | 非交互批准 hosted 变更 | **只允许来自命令行 flag 或进程环境变量**：CLI 明确不读 `supabase/.env` 或其它 `.env` 文件里的 `SUPABASE_YES` |

`--remote` 是可选值 flag（`--remote[=<ref|branch|url>]`）：
- 用空格分隔（如 `--remote abcdef...`）可能无法绑定值，**一律写成 `--remote=<ref>` 或 `--remote=<url>`**（`=` 紧跟值）。
- 裸写 `--remote`（不带 `=` 和值）表示使用 `supabase/.temp/project-ref` 里 link 的项目——在非默认工作目录或 Agent 环境里**不要用裸 `--remote`**，显式传 `--remote=<ref>`。
- 密码不要通过 `--password` 出现在 argv 里：ref 目标优先用环境变量 `SUPABASE_DB_PASSWORD`；池化连接串（pooler URL）目标的密码由 URL 本身承载（此时 CLI 会忽略 `--password`，密码需 URL 百分号编码）。

### 1.3 迁移可重入性分类（存量库视角）

下表只列对升级安全最关键的类别；判断任意一个文件能否单独重跑前，先看文件头注释，再按下面的规则归类。

| 类别 | 代表文件 | 存量库重跑后果 | 允许动作 |
| --- | --- | --- | --- |
| **A. 灾难性非幂等（DROP 数据表）** | `20261113000000_token_public_badges_reset.sql` | DROP `public.token_public_badges`（含 `token_hash` 的旧模型表），丢失全部徽章与旧令牌 | 存量库**永不重跑**；ledger 漏记只做 §4.2 记录补齐 |
| **B. 结构非幂等（无 `if exists` 的 DROP constraint）** | `20261103000000_token_hourly_project_key.sql` | 已应用时重跑报 `42704`（约束已不存在）；若上次非原子中断则表可能**没有主键**或残留同名普通索引（`42P07`） | 仅靠 ledger 跳过；部分失败态按 §5.4 修复后**在单事务内**执行 |
| **C. 结构可重入、数据有条件可重入（`drop ... if exists` + `add constraint`）** | `20261101000000`（`token_last4` 长度 CHECK）、`20261114000000`（`display_name <= 30`）、`20261114000001`（`label <= 20`）、`20261126000000`（DO 块找旧 CHECK 后重建 `token_sessions_account_level_source_check`） | 正常在 ledger 中跳过；未记 ledger 且存量数据已满足新约束时重跑可收敛；**若存在违规行则整事务报 `23514` 回滚**（单事务前提下不破坏旧约束） | 不在正常升级重跑；首次应用前必须通过 §2 预检对应 BLOCK 项为 0 |
| **D. 结构可重入、存量重复阻断（`create unique index if not exists`）** | `token_devices_machine_unique`、`token_devices_active_unique`（定义演进文件）、`token_public_badge_settings` 的 `page_token` 唯一索引/约束（`20261114000002`）、`token_public_badges_user_label_unique`（`20261202000001`） | 已存在索引时 no-op；若索引不存在且存量有重复/格式违规，报 `23505` 或 `23514` | 首次应用前预检 `devices_*`、`badge_page_token`、`badge_label_unique_per_user` 必须通过 |
| **E. 常规幂等结构变更（`add column if not exists` / `create index if not exists` / `create or replace function` / RLS GRANT）** | 大部分核心表与 RPC 迁移 | 单条 DDL 可重入，但仍**只允许 ledger 集合差执行**（避免覆盖 demo 定制或后续演进） | 正常走集合差 |
| **F. 环境敏感副作用（Storage 策略、demo 只读加固）** | `20261024000002_storage_avatars_optional.sql`（重建 3 条 avatars 写策略） | 重跑会用 `drop policy if exists` + `create policy` **恢复** `user upload/update/delete own avatar`，覆盖 demo 库第 5 步删掉这 3 条策略的只读加固（见 `docs/demo-instance.md`） | demo 库若发生任何迁移重跑/恢复，完成后必须复查 `docs/demo-instance.md` §1 第 5 步的 3 条写策略已删除 |

> `AGENTS.md` 与部署文档中的旧口径“迁移幂等（例外：`20261113000000`）”已统一修正为指向本手册 §1.3。

---

## §2 升级前只读预检

预检分两部分：**自动预检脚本 / SQL**（拦截所有已知的高危 ledger 与数据漂移）和**人工 ledger 集合差核对**（拦截 `--include-all` 与 out-of-order 隐患）。
两者都通过之前，**禁止执行任何 `db push`、`migration repair` 或手工迁移 SQL**。

### 2.1 方式一（推荐）：只读预检脚本 `scripts/admin/preflight-migrations.mjs`

脚本通过 `supabase db query --log-level info --yes --file supabase/checks/pre-migration-preflight.sql --remote=<目标>` 执行：
- **零隐式目标**：必须显式给 `--remote <target>`（20 位 ref 或池化 URL，等价 `--remote-url <url>`）或 `--linked`（使用当前 `supabase/.temp/project-ref` 的 linked 项目）三者之一，给两个或不给都会拒绝（退出码 `2`）。
- **零写库、零 DDL**：SQL 文件本身只有 SELECT 元数据检查、一个 `DO` 块与最后的 `RAISE EXCEPTION`，不修改任何业务表（`scripts/ci/migration-safety.test.mjs` 断言其无 DDL/DML）。**不加 `--read-only`**：`supabase db query --read-only`（3.4.0/3.8.0 实测）只允许 SELECT/WITH/VALUES/TABLE/SHOW/EXPLAIN，会直接拒绝该 `DO` 块并报 `DbQueryReadOnlyStatementError`；脚本因此传 `--yes` 让托管目标非交互执行。
- **密码不上命令行**：本脚本**永不传 `--password`**。对 ref 目标用 `SUPABASE_DB_PASSWORD` 环境变量；对池化 URL 目标把百分号编码后的密码写进 URL（脚本打印命令时会把 `://user:pass@` 自动脱敏成 `://user:****@`）。
- 默认使用 `npx --yes supabase@3.4.0`；已安装全局 `supabase` 时加 `--supabase-bin supabase`，或用 `--supabase-version x.y.z` 指定 CLI 版本。

```bash
# 0) 先看它到底会执行什么（不连接任何数据库、退出 0）
node scripts/admin/preflight-migrations.mjs --remote <20位project-ref> --print-command

# 1) 用 20 位 project ref + 环境变量密码（推荐，密码不出现在命令行/进程 argv）
# bash / Git Bash:
SUPABASE_DB_PASSWORD='<真实数据库密码>' node scripts/admin/preflight-migrations.mjs --remote <20位project-ref>

# 2) 用 Supabase 池化 Session 连接串（端口 5432，密码需百分号编码）
node scripts/admin/preflight-migrations.mjs \
  --remote-url 'postgresql://postgres.<20位ref>:<URL编码后的密码>@aws-0-<region>.pooler.supabase.com:5432/postgres'
```

需要 Infisical 注入环境变量时（按 `AGENTS.md` 硬性约束 12），前缀 `infisical run --env prod --`；脚本**不会**自动读 `apps/web/.env.local`。
权限说明：Supabase 访问令牌 / PAT 调 `--remote` 需要 `database_read`（以及 CLI 自身的项目读取权限）；`migration repair` 与 `db push` 另需 `database_write`，建议日常预检只用只读权限凭据。

退出码约定：
- **`0`**：预检通过（无 BLOCK；可能有 WARN，见 §2.3 人工判断是否放行）。
- **`1`**：存在 BLOCK（SQL 抛出 `P0001`）或数据库/CLI 连接失败（错误信息会走 stderr，先看末尾报错）。
- **`2`**：参数错误（例如 `--remote` 与 `--linked` 同传、`--remote` 既不是 20 位 ref 也不是合法 URL、或 `--remote` 含 `; & | ' "` 等未转义 shell 字符）或预检 SQL 文件缺失。

### 2.2 方式二：Dashboard SQL Editor 手工执行（无本地 Supabase CLI 时使用）

1. 打开 Supabase Dashboard → 确认左上角**项目名与 project ref 是目标库**（生产 `token-usage` 与 demo `token-usage-demo` **绝不混用**）。
2. 进入 **SQL Editor → New query**，完整复制 `supabase/checks/pre-migration-preflight.sql` **全部内容**，点击 **Run**（整段一次执行）。
3. 查看底部 **Results / Messages（Notices）面板**：
   - 出现绿色成功、`Success. No rows returned` 且 Messages 末尾有 `[PREFLIGHT PASS] ALL CHECKS PASSED (warnings=N)` → 预检无 BLOCK；展开逐条检查 `[PREFLIGHT WARN]` 与 `[PREFLIGHT INFO]`。
   - 出现红色报错 **`ERROR: PRE-MIGRATION PREFLIGHT BLOCKED: N check(s) failed...`（SQLSTATE `P0001`）** → **立即停止升级**。报错消息里按行列出全部失败的 `check_id` 与详情；先在 Messages 里看对应的 `[PREFLIGHT BLOCK]` / `[PREFLIGHT WARN]` 行，再按 §5 对应小节处理。

### 2.3 输出级别与判读口径

| 前缀 | Postgres 级别 | 含义与处理 |
| --- | --- | --- |
| `[PREFLIGHT INFO]` | NOTICE | 上下文信息，不阻塞：`env_target`（库名/用户/PG 版本/是否只读事务）、`ledger_status`（ledger 行数与最大版本）、`hourly_baseline`（`token_usage_hourly` 行数与 `sum(total_tokens)`，升级前后必须相等）、`avatars_bucket`（桶大小/MIME 限制，demo 需额外核对写策略） |
| `[PREFLIGHT PASS]` | NOTICE | 单项通过；最后一行 `ALL CHECKS PASSED (warnings=N)` 是总结 |
| `[PREFLIGHT WARN]` | WARNING（个别为 NOTICE） | **需要人工确认的异常状态**，预检脚本不会因此返回非零，但**升级前必须逐条读懂并记录处置结论**（如 `ledger_missing`、`badge_reset_legacy_pending`、`rls_disabled`） |
| `[PREFLIGHT BLOCK]` | WARNING + 汇总 `P0001` 异常 | **硬阻断**：至少一项必须修复（§4 或 §5），修复后重跑预检直到 0 BLOCK |

注：`supabase db query`（3.4.0/3.8.0 实测）不显示 `RAISE NOTICE`，脚本只能提供退出码信号（`0` = 无 BLOCK；非 `0` = 存在 BLOCK 或连接/CLI 失败），看不到逐项 `[PREFLIGHT PASS|INFO|WARN|BLOCK]`。需要逐项输出与 WARN 人工确认时，用 §2.2 的 Dashboard SQL Editor 执行同一份 SQL（Notices 面板显示全部 NOTICE/WARNING）。脚本的 `--print-command` 可打印脱敏命令供手工执行。

### 2.4 必须人工核对的 ledger 集合差（预检不替代这一步）

预检 SQL 无法替代 `migration list` 与 `db push --dry-run` 的文件级核对。每次升级都按以下步骤留档：

1. **保存升级前基线**（在 SQL Editor 只读执行并截图/存档）：
   ```sql
   select version, name from supabase_migrations.schema_migrations order by version;
   select count(*) as hourly_rows, coalesce(sum(total_tokens), 0) as hourly_tokens from public.token_usage_hourly;
   ```
   （若提示 `relation "supabase_migrations.schema_migrations" does not exist`，说明 ledger 缺失，先走 §4.1，**不要直接 db push**。）
2. **列出 CLI 视角差异**（只读）：
   ```bash
   npx --yes supabase@3.4.0 migration list --remote=<20位project-ref>
   ```
   同时在本地对照文件名清单：
   ```bash
   ls supabase/migrations/*.sql
   ```
3. **预期结果**：`migration list` 中 Remote 列缺失的 Local 版本，**恰好等于**你本次准备发布的新增迁移版本集合；`20261113000000` 在所有已上线过它的环境上必须显示为已记录（在 Remote 列）。
4. **若使用 `supabase db push`**（仅在第 3 步 100% 吻合时）：
   ```bash
   # 必须先看 dry-run：输出的文件名集合必须与预期新增迁移完全一致
   SUPABASE_DB_PASSWORD='<密码>' npx --yes supabase@3.4.0 db push --remote=<20位project-ref> --dry-run

   # dry-run 精确无误后（绝不可加 --include-all / --include-seed / --include-roles）：
   SUPABASE_DB_PASSWORD='<密码>' npx --yes supabase@3.4.0 db push --remote=<20位project-ref> --yes
   ```
   - **如果 dry-run 里多出任何历史文件，或 CLI 提示 `Found out-of-order migrations`**：不要输入 `y`，不要加 `--include-all` 强行推！转到 **§4.1 / §4.3** 修 ledger。
   - **增量迁移早于远端最大版本**（例如从历史分支合入一个版本号 `< max(ledger)` 的迁移，如 `20261203000000`）：默认 `db push` 不会安全地只挑该文件；此时用下方的 **SQL Editor 单文件增量路径**（最可控）逐个执行本次差集中的每个文件。
5. **SQL Editor 单文件增量路径（最推荐用于少量新迁移与乱序新迁移）**：
   对本次差集中的**每一个**迁移文件 `YYYYMMDDHHMMSS_<name>.sql` 按版本升序依次执行：
   1. 再次确认文件**不是** `20261113000000_token_public_badges_reset.sql`（除非当前库是**全新空库首次 bootstrap**）。
   2. 在 SQL Editor 新建查询，贴入**该单个文件完整内容**，整批 Run（SQL Editor 对单次整批执行出错回滚）。
      - 若本地装有 `psql`，也可单文件原子执行（把 SQL 执行与 ledger 写入放进同一个 `-1` 事务）：
        ```bash
        # 仅对已确认差集的非 reset 迁移文件使用；示例为通用模式，生产执行前再次核对文件路径与目标 URL
        psql --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction \
          --dbname="$TARGET_DB_URL" \
          -f supabase/migrations/<文件名>.sql \
          -c "insert into supabase_migrations.schema_migrations (version, name) values ('<14位版本>', '<name 不含 .sql>') on conflict (version) do nothing;"
        ```
   3. 成功后**立即**把该版本补进 ledger（如果第 2 步用的是 SQL Editor 且文件内本身不含 `schema_migrations` insert——本项目迁移文件均不写 history 表）：
      ```bash
      SUPABASE_DB_PASSWORD='<密码>' npx --yes supabase@3.4.0 migration repair \
        --remote=<20位project-ref> --status applied <14位版本> --yes
      ```
   4. 跑下一个文件前确认上一步已 Success。若中间某文件失败：**不要跳过错文件继续跑依赖它的后续迁移**（先记录错误码，原子回滚已保证该文件无残留；若怀疑非原子执行，先重跑 §2 预检确认无 `hourly_pk_state` / `ledger_schema_drift`）。

### 2.5 常用只读排查 SQL（对应预检 `hint` 的 §2 巡检）

以下查询全部只读，可在 SQL Editor 直接执行：

```sql
-- 2.5.1 ledger 概览
select count(*) as applied_count, min(version) as min_version, max(version) as max_version
from supabase_migrations.schema_migrations;

-- 2.5.2 关键迁移版本是否已记入 ledger
select version, name from supabase_migrations.schema_migrations
where version in ('20261103000000', '20261113000000', '20261113000001', '20261126000000', '20261202000001')
order by version;

-- 2.5.3 徽章表现状：旧模型用 token_hash，新模型用 token 明文或 settings/page_token（先看列结构再跑对应查询）
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'token_public_badges'
order by ordinal_position;

-- 2.5.4 token_usage_hourly 主键列与同名索引
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.token_usage_hourly'::regclass and contype = 'p';
select indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename = 'token_usage_hourly' and indexname like '%pkey%';

-- 2.5.5 token_sessions 中账户级来源行（20261126000000 的阻断源）
select source, count(*) from public.token_sessions
where lower(source) in ('cursor', 'trae-cn', 'freebuff')
group by source order by count(*) desc;

-- 2.5.6 demo 库 avatars 写策略检查：demo 库应只保留 SELECT（public read avatars），无 INSERT/UPDATE/DELETE 策略
select policyname, cmd from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname like '%avatar%';
```

---

## §3 本地一次性库预演（三场景）

生产或 demo 升级前，如果本次包含**新增迁移、收紧约束/唯一索引、主键变更或历史 ledger 不齐**，先在本地一次性库预演。
预演脚本：`scripts/admin/migration-rehearsal.mjs`。

### 3.1 硬安全边界与运行前提

脚本内置不可绕过的防线：
1. **仅限本机一次性库**：`--url` 的 host 必须是 `127.0.0.1` / `localhost` / `::1` / `host.docker.internal`；任何其它 host（包括 Supabase 直连域名 `db.<ref>.supabase.co`、池化域名 `*.pooler.supabase.com`、内网 IP）**无条件拒绝，传 `--yes` 也不放行**。用户名形如 `postgres.<20位ref>`（托管池化身份）也一律拒绝。
2. **默认只 dry-run**：不带 `--yes`（或显式 `--dry-run`）时不执行任何 DDL/DML，只向 stdout 输出 JSON 计划（含 `pending`、`excludedResetFiles`、`totalMigrationFiles`）。传入的 `--seed-sql` / `--cleanup-sql` / `--verify-sql` 文件若不存在，在计划阶段就报错退出。
3. **`20261113000000` 永不在增量集合中自动出现**：`selectPendingMigrations` 总是把 `20261113000000` 放进 `skippedReset`。只有**同时**满足 ① ledger 为空（全新库）、② 传 `--include-reset-on-fresh`、③ 传 `--allow-reset-bootstrap` 三个条件才会纳入。Pass 2/Pass 3 永不自动补跑 reset；`--expect-failure-on` 明确拒绝 `20261113000000`（防止意外执行成功 DROP 演练数据）。
4. **每条 SQL 用 `psql --no-psqlrc --no-password -v ON_ERROR_STOP=1 --single-transaction` 执行**：全部参数走数组不经 shell 拼接；任何非零退出立即停止后续步骤（预期失败测试除外）。

运行前提：
- 本机安装 `psql`（PostgreSQL 客户端，≥14；不在 PATH 时用 `--psql <path>` 或环境变量 `PSQL_BIN`）。
- **目标库必须是带 Supabase schema/角色的 Postgres**（因为迁移引用 `auth.users`、`storage.buckets`、`storage.objects` 和 `service_role`/`anon`/`authenticated` 角色）：
  - 推荐本机跑 `npx --yes supabase@3.4.0 start`（本地 Supabase 栈，连接串通常 `postgresql://postgres:postgres@127.0.0.1:54322/postgres`）；或
  - 用 Docker 起一次性 `supabase/postgres` 容器（自带 `auth`、`storage` schema 与角色），例如映射到 `127.0.0.1:55432`。
  - **不要用裸 `postgres:xx` 官方容器直接跑全量迁移**：它缺少 `auth` / `storage` schema 与 Supabase 角色，会在早期迁移就报 `3F000 schema "auth" does not exist` 或角色不存在。
- **全新空库建库与用脚本跑本地栈的区别**：如果本机执行了 `supabase start`，本地栈已经把 `supabase/migrations/` 里的迁移（含 `20261113000000`）自动跑过一遍了！所以它**不是空库**。要做“全新库 bootstrap”预演，请建一个新的空数据库（例如 `postgres` 库里 `create database rehearsal_fresh;` 并在该库先执行 `create schema if not exists auth; create table if not exists auth.users (id uuid primary key);` 的最小桩——仅限 `127.0.0.1` 本地演练库；或使用 `supabase/postgres` 全新数据卷）来跑。最简单可控的全新库方案：起一个**全新数据卷**的 `supabase/postgres` 容器，不运行 `supabase db reset`/`db push`，直接对空 `postgres` 库使用本脚本。

### 3.2 脚本执行顺序（务必按此顺序设计预演数据）

带 `--yes` 执行时，严格按以下顺序：
1. `ensureLedger`（若无则建 `supabase_migrations.schema_migrations`）与读取已记版本。
2. 若传 `--existing-through <14位版本>`：把 `version <= 该版本` 的迁移全部写入 ledger（**只写 ledger，不执行那些 SQL**）。
   - **正确用途**：仅用于**已经把该版本 schema 恢复好**的备份库（`pg_dump` 备份只恢复了数据表/序列，没带 Supabase 远端 history 表，需要把已知已应用基线补记进演练库 ledger）。
   - **严禁**在空库上用它“跳过建早期表”——后续迁移依赖早期表会立刻报 `42P01`。
3. **Pass 1**：应用当前 `pending`（跳过 `--exclude v1,v2` 指定的版本；`20261113000000` 仍按 §3.1 规则守卫）。每执行完一个文件立即在演练库写 ledger。某文件失败 → 整个脚本立即退出 `1`。
4. 若传 `--seed-sql <file>`：执行预置/脏数据脚本（同样 `--single-transaction -v ON_ERROR_STOP=1`，必须自身合法执行成功，或者故意在受控子步骤里失败——**脏数据要在目标约束尚未加上时插入**，所以目标迁移版本要放进 `--exclude` 在 Pass 1 先扣住，seed 插在 Pass 1 之后）。
5. 若传 `--expect-failure-on v1,v2`：逐个以 `psql` 跑对应迁移文件并断言**退出码非 0**（模拟脏数据被新 CHECK/约束拦下并整体回滚）。预期失败**不写 ledger**；若某文件意外退出 `0`（说明它竟然成功了），脚本立即报错退出 `1`。
6. 若传 `--cleanup-sql <file>`：执行操作者批准的清理/修复 SQL（例如删除或改写刚被验证会阻断迁移的脏行）。
7. **Pass 2**：对剩余全部 `pending` 正常执行（包含 `--exclude` 扣下且未被失败回滚的迁移、以及 Pass 1 之后新扣/剩余的迁移）。这里任何失败都会让脚本退出 `1`——**这就验证了「清理后同一迁移能干净通过」**。
8. 若传 `--verify-sql <file>`：执行验收断言 SQL（建议用带 `DO $$ ... assert ... $$` 的断言脚本，不通过则抛错）。
9. **Pass 3**：重算集合差；若还有未应用文件打印 `WARN`（未清空 `--exclude` 残留时可见），最后输出 `[rehearsal] DONE`。

> 与 Supabase CLI 的细微差异（仅在本地演练脚本内）：脚本在每个迁移 SQL 事务提交后，紧接着用独立事务写演练库 ledger（而生产上 `db push` 是同一事务写两者）。预演只在 `--single-transaction` 下跑单文件 SQL，所以 SQL 本身仍是原子的。

### 3.3 场景 A：全新库全量建库（首次 bootstrap）

目标：验证从空库按序跑完全部迁移（含 `20261113000000` 首次徽章模型建表与后续模型演进）能一次成功，且再跑一遍无新增。

```bash
# URL 指向全新、没有任何业务表的本地一次性库
DB_URL='postgresql://postgres:postgres@127.0.0.1:55432/postgres'

# 1) 先看计划（dry-run，不改库）：pending 应包含 20261113000000，appliedInLedger=0
node scripts/admin/migration-rehearsal.mjs --url "$DB_URL" --include-reset-on-fresh --allow-reset-bootstrap

# 2) 真执行：双 flag 仅允许 ledger 为空的新库带入 20261113000000
node scripts/admin/migration-rehearsal.mjs \
  --url "$DB_URL" --yes \
  --include-reset-on-fresh --allow-reset-bootstrap

# 3) 不重启、不重导数据，直接再跑一次：证明集合差为 0（幂等稳态）且 reset 被跳过
node scripts/admin/migration-rehearsal.mjs --url "$DB_URL" --yes
# 预期日志最后一行形如：DONE: reset guard active (1 file(s) excluded from automatic incremental set).
```

也可以用 SQL Editor / `psql` 手工演练全新空库（仅限确认没有任何数据的本地库）：

```bash
# 仅在 127.0.0.1 本地全新空库执行；按文件名升序单文件事务执行，跳过任何非 14 位前缀文件
for f in supabase/migrations/*.sql; do
  psql --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction --dbname="$DB_URL" -f "$f"
done
```

### 3.4 场景 B：存量库增量升级 + 脏数据拦截 + 清理后重跑通过（以 `20261126` 为例）

目标：模拟存量库里混入了 `source = 'freebuff'`（大小写变体如 `'FreeBuff'` 同理）的行，`20261126000000_token_sessions_account_level_freebuff.sql`
第一次因 `23514` 原子失败回滚（旧约束完好、行仍在、ledger 不记），清理脏行后重跑该迁移成功，对账行数与总额符合预期。

下面示例在**已有早期 schema 的本地备份恢复库**上演示（也最容易验证对账基线；如果是空库，先按场景 A 跑到不含 `20261126` 之前的基线，或用 `--exclude` 在 Pass 1 扣住 `20261126`——注意 Pass 1 若跑比 `20261126` 晚的迁移，需确认它们不依赖被扣文件的产物；最稳妥的是在备份恢复库上做）。

准备两个临时 SQL 文件（放在本地临时目录，勿提交真实数据）：

`seed-dirty.sql`（插入合法满足旧约束、但违反 `20261126` 新约束的数据；外键需指向真实存在的 `auth.users` 与 `token_devices`，没有就先造两行假 ID）：

```sql
-- 确保有一条测试用户与设备满足外键（固定 UUID，仅在本地一次性库）
insert into auth.users (id)
values ('00000000-0000-4000-8000-0000000000b1')
on conflict (id) do nothing;

insert into public.token_devices (id, user_id, device_name, platform)
values ('00000000-0000-4000-8000-0000000000d1',
        '00000000-0000-4000-8000-0000000000b1',
        'rehearsal-device', 'darwin')
on conflict (id) do nothing;

-- 20261126 之前 token_sessions 内联 CHECK 只禁 cursor/trae-cn，所以 'freebuff' 能插入
insert into public.token_sessions (
  user_id, device_id, source, session_id,
  started_at, ended_at,
  input_tokens, cached_input_tokens, cache_creation_input_tokens, output_tokens, reasoning_output_tokens, total_tokens
) values (
  '00000000-0000-4000-8000-0000000000b1',
  '00000000-0000-4000-8000-0000000000d1',
  'freebuff', 'rehearsal-session-1',
  now() - interval '1 hour', now(),
  10, 0, 0, 5, 0, 15
);
```

`cleanup-dirty.sql`（模拟 §5.5 获批后的清理——只清理演练插入的违规行，绝不一刀切删正常数据）：

```sql
delete from public.token_sessions
where session_id = 'rehearsal-session-1'
  and lower(source) = 'freebuff';
```

`verify-rehearsal.sql`（验收：约束已生效、失败文件已补记 ledger、对账基线仍在）：

```sql
do $$
begin
  assert exists (
    select 1 from pg_constraint
    where conrelid = 'public.token_sessions'::regclass
      and conname = 'token_sessions_account_level_source_check'
  ), 'expected token_sessions_account_level_source_check to exist';
  assert exists (
    select 1 from supabase_migrations.schema_migrations where version = '20261126000000'
  ), 'expected 20261126000000 in rehearsal ledger after pass 2';
  assert not exists (
    select 1 from public.token_sessions where session_id = 'rehearsal-session-1'
  ), 'dirty rehearsal row must have been cleaned';
end $$;
```

运行预演命令（从**已恢复旧 schema 且未带 `20261126`** 的备份库开始；若 ledger 表未随备份带过来，用 `--existing-through` 传备份对应的最后迁移版本）：

```bash
DB_URL='postgresql://postgres:postgres@127.0.0.1:55432/postgres'

# 若是从生产/预发 pg_dump 恢复（无 schema_migrations 表），加 --existing-through <备份时点最大14位版本>；
# 若已有完整 schema_migrations，省略 --existing-through 即可。先用 dry-run 核对 pending 只含预期增量：
node scripts/admin/migration-rehearsal.mjs --url "$DB_URL"

# 真执行：Pass 1 扣住 20261126 → seed 脏行 → 验证 20261126 必失败 → cleanup → Pass 2 成功应用 20261126 → verify
node scripts/admin/migration-rehearsal.mjs \
  --url "$DB_URL" --yes \
  --exclude 20261126000000 \
  --seed-sql /tmp/seed-dirty.sql \
  --expect-failure-on 20261126000000 \
  --cleanup-sql /tmp/cleanup-dirty.sql \
  --verify-sql /tmp/verify-rehearsal.sql
```

预期输出关键行：
- `Expecting 20261126000000_... to FAIL and roll back atomically ...`
- `Observed expected failure (exit 3): ERROR: check constraint "token_sessions_account_level_source_check" ...`（23514 被捕获）
- `[rehearsal] Applying staged cleanup/remediation ...`
- `[rehearsal] Applying 20261126000000_token_sessions_account_level_freebuff.sql ...` 并成功
- `[rehearsal] DONE: reset guard active ...`

同时验证 **`20261113000000` 没有在场景 B 中被重放**：如果演练库是从带旧徽章/新徽章数据的备份恢复的，结束后执行 `select count(*) from public.token_public_badges;` 与升级前对比，行数不变。

### 3.5 场景 C：`20261103000000` 主键迁移与部分失败态演练

`20261103000000_token_hourly_project_key.sql` 做三件事：加列 `project_key`（默认 `''`）、drop 旧 5 列 PK `token_usage_hourly_pkey`、add 含 `project_key` 的 6 列 PK。
演练两件事：① 正常迁移前后对账基线完全一致；② 模拟非原子中断后的“无主键/缺约束”库按 §5.4 修复后成功升级。

```bash
# 1) 正常路径：在未执行过 20261103 的本地一次性库先执行 upgrade（不带 --exclude），
#    并在 --verify-sql 中执行：
#    assert (select count(*) from token_usage_hourly) = <预期行数>
#         and (select coalesce(sum(total_tokens),0) from token_usage_hourly) = <预期总 tokens>;
# 同时检查 pg_constraint 中 6 列 PK 存在。

# 2) 部分失败路径（在 --exclude 20261103000000 扣住、Pass 1 结束后用 --seed-sql 模拟非原子残骸）：
#    seed-partial-pk.sql 内容（模拟旧环境跑到一半 drop 了 PK 但没 add 新 PK）：
#      alter table public.token_usage_hourly drop constraint if exists token_usage_hourly_pkey;
#    或者只 add project_key 列并留 NULL（模拟手工加列）：
#      alter table public.token_usage_hourly add column if not exists project_key text;
#      update public.token_usage_hourly set project_key = null;
#    然后跑 --expect-failure-on 20261103000000（此处 bare drop constraint 非 if exists，直接失败回滚），
#    再用 --cleanup-sql 执行修复（见 §5.4 的重建 PK SQL），Pass 2 干净跑过 20261103000000。
```

---

## §4 Ledger 漂移与 `migration repair` 处置

`migration repair` **只改 `supabase_migrations.schema_migrations` 这张账本表**，既不建表也不删表。它是修账本的手术刀，不是修数据的创可贴：
**每次运行前，必须用 SQL 验证“账本要写/删的这个状态”在 schema 上真的成立**，操作前导出当前 ledger 快照备份，并获得操作者放行。

### 4.1 `WARN ledger_missing`：远端没有 `supabase_migrations.schema_migrations` 表

触发条件：`to_regclass('supabase_migrations.schema_migrations') is null`。

典型成因：最初建库时是用 SQL Editor 手工贴的迁移，从来没用过 `supabase db push`（Supabase CLI 只有在 `db push` / `migration repair` 等操作时才会创建 `supabase_migrations` schema 与表）。

后果：**此时跑 `db push`，CLI 会以为远端 0 个迁移已应用，尝试把全部本地文件（含 `20261113000000` 或 `20261103`）重放一遍！**

处置步骤（严禁跳过）：
1. **不要运行 `db push`，也不要跑 `supabase migration repair`（旧版 CLI 在 ledger 表不存在时 `repair` 可能自动建表或报 schema 不存在，取决于具体命令路径；无论哪种都先按下法确认状态）**。
2. 先盘点 schema 实际进度：执行 §2.5.1–2.5.4 及关键对象检查，确定每个迁移文件的实际效果是否已经在库里。
   - 判定版本号 `V` 是否“已在 schema 中生效”：查该迁移的核心产物（表、列、约束名、索引名或 `pg_get_functiondef`）是否都存在。
   - 对 `20261113000000` 这类破坏性重置：**必须确认新徽章模型已经上线且数据完整**（`public.token_public_badge_settings` 存在、`token_public_badges` 已是新列结构而非 `token_hash` 列）才能把它标为 applied；如果库里其实还是旧 `token_hash` 表，见 §5.1（首次升级需备份+批准，绝不能用 repair 掩盖）。
3. 初始化 ledger 表（在 SQL Editor 一次性执行 DDL，与 Supabase CLI 表结构一致）：
   ```sql
   create schema if not exists supabase_migrations;
   create table if not exists supabase_migrations.schema_migrations (
     version text primary key,
     statements text[],
     name text
   );
   ```
4. 把**已确认 schema 效果存在**的历史版本逐批标为 applied（先小批核对，不要盲填 `max` 之后的空洞）：
   ```bash
   SUPABASE_DB_PASSWORD='<密码>' npx --yes supabase@3.4.0 migration repair \
     --remote=<20位project-ref> --status applied \
     20261024000000 20261024000001 <...已逐个核实效果的14位版本...> --yes
   ```
   - 注意 Supabase 远端 history 习惯把**成功执行的每个迁移**记一行；若某历史文件当时确实没执行、schema 也没它的效果，**不要标 applied**（留作 pending 走 §2.4 增量补跑）。
5. 重跑 §2.1 预检与 `migration list --remote=<ref>` + `db push --dry-run`（或单文件差集），确认剩余待跑版本与本次目标新增集合完全一致。

### 4.2 `BLOCK badge_reset_replay_guard`：新徽章模型已上线，但 ledger 漏记 `20261113000000`

触发条件：库里已是新徽章模型（`token_public_badges` 有 `token` 列，或 `public.token_public_badge_settings` 存在），但 ledger 中**没有** `version = '20261113000000'`（或 ledger 表不存在）。

这是**最危险的一种漂移**：任何不带排除逻辑的 `db push`（尤其加 `--include-all`）都会重跑 `20261113000000` → **DROP 现有 `token_public_badges`，清空所有用户徽章与令牌**。

处置步骤：
1. **立即冻结一切 `db push`**。不需要也不应该重跑迁移 SQL——schema 已经是新的了，缺的只是 ledger 那一行。
2. **先做逻辑备份/确认平台备份可用**（见 §6.1），并执行以下只读确认 SQL：
   ```sql
   -- 确认 token_public_badges 当前行数与非空事实（记下来，修完后行数必须不变）
   select count(*) as badge_rows from public.token_public_badges;
   -- 确认新模型结构：存在 token 列或 token_public_badge_settings 表，而非旧 token_hash 唯一列
   select column_name from information_schema.columns
   where table_schema = 'public' and table_name = 'token_public_badges' and column_name in ('token', 'token_hash');
   select to_regclass('public.token_public_badge_settings') as settings_table;
   ```
   - 若发现仍是 `token_hash` 旧列且无 `token_public_badge_settings`，说明**新模型其实还没完整上线**，不要用 repair 掩盖，转 §5.1 做首次徽章模型升级流程。
   - 若确认新模型已生效，继续第 3 步。
3. **只写 ledger 记录**（`repair` 不执行 SQL，因此不会 DROP 任何表）：
   - 若 ledger 表已存在：
     ```bash
     SUPABASE_DB_PASSWORD='<密码>' npx --yes supabase@3.4.0 migration repair \
       --remote=<20位project-ref> --status applied 20261113000000 --yes
     ```
   - 若 ledger 表不存在：先按 §4.1 第 3–4 步建表并补齐所有已生效历史版本（**尤其 `20261113000001` 及之后所有已生效迁移一起补齐，不能只补 `20261113`**，否则 `db push` 仍会去跑后续建表/加列文件）。
   - 也可在 SQL Editor 直接写单行（效果等价于 `repair --status applied`，原子且无交互提示）：
     ```sql
     insert into supabase_migrations.schema_migrations (version, name)
     values ('20261113000000', 'token_public_badges_reset')
     on conflict (version) do nothing;
     ```
4. **验证闭环**：
   - 重跑预检，`badge_reset_replay_guard` 必须变为 `PASS`；
   - `select count(*) from public.token_public_badges;` 与第 2 步完全一致（一行没少）；
   - `migration list` 与 `db push --dry-run` 中**不再出现 `20261113000000`**，且剩余待执行列表精确等于预期新增迁移。

### 4.3 `BLOCK ledger_schema_drift`：ledger 说跑过了，但 schema 效果缺失（或相反）

预检覆盖三类典型矛盾（详情字符串前缀区分）：

| 详情子标签 / 条件 | 含义 | 正确处理方向 |
| --- | --- | --- |
| `badge_reset_schema_drift`：ledger 有 `20261113000000`，但 `token_public_badges` 仍有 `token_hash` 旧列 | 有人手工把 ledger 标了 applied 但实际没跑过 reset，或跑了 reset 后被旧备份回灌/部分恢复 | **立即停止 db push**。若目标就是要升级到旧徽章重置模型：先做备份、向操作者确认旧徽章失效影响，然后在本地预演确认后于维护窗口执行 `20261113000000` + 其紧邻后续建表迁移（按集合差补跑缺失的后续文件，见下）；若不打算重置旧徽章，先评估当前 schema 数据归属，绝不能半新半旧混跑 |
| ledger 有 `20261113000000` 但 `public.token_public_badge_settings` 不存在（`20261113000000->settings missing`） | 只单独跑了 `20261113000000`（把旧表 drop 了），却没跑紧挨着的后续建表文件（如 `20261113000001`）；或 `repair` 只标了 `20261113000000` | **不要先跑 repair 改 ledger**，直接看 `supabase/migrations/` 在 `20261113000000` 之后、当前 schema 又缺失的相关文件（特别是 `20261113000001` 及后续徽章迁移），确认它们未在 ledger 中记录或已被标记后，**按集合差原子补跑缺失文件**（§2.4 第 5 步单文件单事务执行），全部跑完再核对预检 |
| ledger 有 `20261103000000` 但 `token_usage_hourly` 无 `project_key` 列（`20261103000000->project_key missing`） | ledger 被误标 applied，或库是从更早备份恢复的但 history 表被保留 | **确认列确实不存在后**：把 ledger 里这条假记录改为 `reverted`，让下一次升级重新原子执行 `20261103`：`npx --yes supabase@3.4.0 migration repair --remote=<ref> --status reverted 20261103000000 --yes` → 重跑预检（确认 `hourly_pk_state` 为 5 列 PK 的 `PASS` 或 `project_key` 已就绪）→ 按 §2.4 只跑 `20261103000000` 增量 |
| ledger 有 `20261202000001` 但索引 `token_public_badges_user_label_unique` 不存在 | ledger 误标或手工恢复丢了索引 | 先跑 §2.3 `badge_label_unique_per_user` 检查确认无重名 BLOCK：无重名时可用 `reverted` + 单事务补跑 `20261202000001`（因为 `create unique index` 若因重名失败会整体回滚，不会留半个索引） |

通用原则：
- **`reverted`（把 ledger 改回未执行）**：只在你准备**重新执行该文件 SQL**、且该文件 SQL **能安全重入或在缺失状态下执行成功**时才能用（像 `20261113000000` 这样有 DROP 破坏性的文件**绝不能用 `reverted` 去让它重跑**，见 §4.2）。
- **`applied`（把 ledger 标为已执行）**：只在 SQL 已经手工成功执行完、或确认 schema 效果已 100% 达成时才用（如 §4.2 补 `20261113000000`）。
- 改完任何 ledger 后，必须依次复查：① 预检 0 BLOCK ② `migration list` ③ `db push --dry-run` 只剩目标新增文件。

---

## §5 预检 BLOCK / WARN 逐项修复手册

执行本节任何**写数据（UPDATE/DELETE/INSERT/ALTER）**语句前，必须同时满足：
1. 已做升级前备份（或确认 Supabase PITR/每日备份可用且时间点在动手前）。
2. 对应修复 SQL **已在本地一次性库预演通过**（§3）。
3. **获得操作者明确批准**（尤其是删行、改用户自定义名称、重置徽章、吊销重复设备等影响用户数据的动作）。**生产与 demo 库严格隔离，绝不跑错项目**。

### 5.1 `WARN badge_reset_legacy_pending`：旧 `token_hash` 徽章模型尚未升级（及误重放后的恢复）

触发条件：`token_public_badges` 仍是旧模型（有 `token_hash` 列、无新模型 `token` 列），系统正首次准备执行 `20261113000000`。

事实说明：这不是预检失败，而是**明确的业务破坏性升级提醒**——`20261113000000` 是审计模型迁移中唯一**有意清空旧徽章**的步骤：它会 `drop table if exists public.token_public_badges`，随后由 `20261113000001` 等迁移建立新徽章体系。升级完成后：
- 所有旧徽章令牌（存 hash 的）与旧公开徽章 URL 失效，用户需要重新开启/生成徽章；
- 旧的自定义 label/展示设置若只存在被 drop 的旧表中，也无法自动带过来（这是该历史设计决策的预期行为，不是 bug）。

正确操作顺序：
1. 确认这是**首次**升级且确实要切到新徽章模型，向操作者说明“旧公开徽章 URL 将全部失效、用户需重新生成徽章”，拿到**明确同意**。
2. 执行升级前逻辑备份（至少备份 `public.token_public_badges` 以及届时会被重命名的相关表；生产建议直接用 `pg_dump --data-only --table=public.token_public_badges ...` 并确认 Supabase 平台最近备份点）。
3. 确保 `20261113000000` 与它之后的后续文件**按顺序连续、各自单事务**执行（不要让 `20261113000000` 与 `20261113000001` 分开数天执行，否则 §4.3 的 `settings missing` 漂移就会出现）：
   - 执行完一个文件立即 `migration repair --status applied <ver> --yes` 记 ledger（或用 §2.4 单事务 `psql -1` 带 ledger insert 的方式）。
   - **严禁**在 `20261113000000` 还没跑时把它 `repair --status applied`（否则 `settings` 表永远建不出来，预检 §4.3 直接 BLOCK）。
4. 升级后验证：新表结构与 RLS（`token_*` 表 RLS enabled、无 anon/auth policy）符合 `docs/badge.md`，走一次创建/查看徽章冒烟测试。

**如果误重放了 `20261113000000`（徽章表已被 DROP 清空）——事故恢复：**
1. **立刻停止写入与任何新的 `db push`**，保留现场（不要试图手工造空数据糊弄过去）。
2. 优先走 Supabase **Point-in-Time Recovery (PITR)**（若套餐开启）或最近一次的**平台每日备份/物理备份**恢复到事故发生前的时间点；恢复到新分支/新实例验证无误后按平台流程切换。
3. 若只有 `pg_dump` 逻辑备份：把备份中的 `public.token_public_badges` 旧模型数据与当时的 `token_public_badge_settings` 等关联表一起恢复到**隔离恢复库**核对完整性，再在维护窗口内回切数据库或按备份原结构恢复（此时 ledger 必须对应回滚前状态，防止再次自动重放）。
4. 恢复后重跑 §2 全套预检，重点确认 `badge_reset_replay_guard` 为 `PASS`（即 ledger 已正确记录 `20261113000000`），并核对徽章行数与恢复目标一致。具体回滚流程同时参考 §6。

### 5.2 `BLOCK badge_display_name_length`（>30 字符）与 `BLOCK badge_label_length`（>20 字符）

对应迁移：
- `20261114000000`：收紧 `token_public_badge_settings.display_name` CHECK 为 `char_length(display_name) <= 30`。
- `20261114000001`：收紧 `token_public_badges.label` CHECK 为 `char_length(label) <= 20`。

失败机制：迁移会先 `drop constraint if exists` 旧长度约束再 `add constraint` 新约束；只要表里有超长行，`add constraint` 报 **`23514`**。整批事务执行时旧约束也会随事务回滚保住，但迁移无法前进。

处理原则：**不要放宽迁移里的 30 / 20 上限**（上限与 UI/API 校验契约一致，见 `docs/badge.md`）。由操作者选择数据处置方式：

```sql
-- 先只读查看违规明细（确认是谁的数据、超长多少）
select user_id, char_length(display_name) as len, display_name
from public.token_public_badge_settings
where char_length(display_name) > 30
order by len desc;

select user_id, label, char_length(label) as len, revoked_at
from public.token_public_badges
where label is not null and char_length(label) > 20
order by len desc;
```

获批修复 SQL（二选一，**优先方案 A 按码点截断并通知用户**，避免 `left()` 意外切断多字节字符——Postgres `left(text, n)` 与 `char_length` 都按字符计，天然按码点截断）：

```sql
-- 方案 A（获批后执行）：按新契约上限截断超长文本（幂等，可安全重跑直到 0 行受影响）
update public.token_public_badge_settings
set display_name = left(display_name, 30)
where char_length(display_name) > 30;

update public.token_public_badges
set label = left(label, 20)
where label is not null and char_length(label) > 20;

-- 方案 B（操作者明确指定新值时使用，逐行精确改）：
-- update public.token_public_badge_settings set display_name = '<新名称 ≤30 字>' where user_id = '<uuid>';
```

完成后重跑预检，确认两项变为 `PASS`（`all ... values <= 30 chars` / `<= 20 chars`），再按集合差执行迁移。若 `label` 截断后与同用户另一徽章撞重名，会同时触发 §5.3 `badge_label_unique_per_user` BLOCK——一起处理后复检。

### 5.3 `BLOCK badge_page_token`（格式非法/重复）与 `BLOCK badge_label_unique_per_user`（同用户重名）

#### 5.3a `badge_page_token`

对应迁移：`20261114000002` 引入公开页 `page_token` 唯一约束/索引（值须满足 `^tu_page_[A-Za-z0-9_-]{32}$` 或 NULL；详情子标签在预检输出里会细分为 `badge_page_token_format` / `badge_page_token_duplicate`，预检行 `check_id` 前缀统一为 `badge_page_token`）。

先只读查看：

```sql
select page_token, count(*) as cnt
from public.token_public_badge_settings
where page_token is not null
  and (page_token !~ '^tu_page_[A-Za-z0-9_-]{32}$')
group by page_token
order by cnt desc;

select page_token, count(*) as cnt
from public.token_public_badge_settings
where page_token is not null
group by page_token
having count(*) > 1;
```

处理原则：
- 非法格式的 `page_token` 通常是早期手工写入或测试残留：**不能猜格式**；经操作者确认后，对非公开使用的无效值设为 `NULL`（或重新生成合法的 `tu_page_` + 32 位 `[A-Za-z0-9_-]` 随机串）。设 NULL 前确认该字段 NULL 的语义是“未开启自定义公开页路径”（详见 `docs/badge.md`）。
- 同一 `page_token` 重复多行：同一公开页短链指向两行设置会导致公开路由不确定归属。**禁止让 SQL 随机保留一行了事**——必须逐行核对 `user_id` 归属，与操作者确认保留哪个用户，为其余行重新生成唯一合法 token 或置 NULL：

```sql
-- 仅为“不属于保留者”的特定 user_id 置 NULL（示例结构，必须替换为操作者确认过的 user_id 列表）
update public.token_public_badge_settings
set page_token = null
where user_id in ('<获批的user_id_1>', '<获批的user_id_2>');
```

#### 5.3b `badge_label_unique_per_user`

对应迁移：`20261202000001` 创建部分唯一索引 `token_public_badges_user_label_unique`：
`(user_id, lower(btrim(label))) where btrim(label) <> ''`。
要点：**同一用户下忽略大小写与首尾空白后非空的 `label` 必须唯一；已吊销（`revoked_at` 非空）徽章也占名额**（历史设计），`''` 或纯空白 label 不受限。

```sql
-- 查看冲突分组（含已吊销行）
select user_id, lower(btrim(label)) as norm_label, count(*) as cnt,
       array_agg(id order by created_at) as badge_ids,
       array_agg(revoked_at is not null) as revoked_flags
from public.token_public_badges
where btrim(coalesce(label, '')) <> ''
group by user_id, lower(btrim(label))
having count(*) > 1
order by cnt desc;
```

获批修复方式（**不要擅自删除用户徽章**）：
- 对同一用户下的重名徽章，把非保留徽章的 `label` 改成用户认可的唯一名称，或在确认后把被弃用的重名副本 `label` 改为 `''` / `null`（`null` 与空白 label 不参与该唯一索引；若产品要求 label 非 null 约束则以表定义为准——先查 `information_schema.columns` 的 `is_nullable`）：

```sql
-- 示例：将操作者指定的不保留徽章改为空标签（不删除徽章本体与统计数据）
update public.token_public_badges
set label = ''
where id in ('<获批的badge_uuid_1>', '<获批的badge_uuid_2>');
```

改完重跑预检确认 `badge_label_unique_per_user` 为 `PASS`。

### 5.4 `BLOCK hourly_pk_state`：`token_usage_hourly` 主键异常 / 非原子中断残骸

对应迁移：`20261103000000_token_hourly_project_key.sql`（把 `project_key` 纳入主键）。
**对账基线（AGENTS.md 硬性约束 8）**：升级前后 `select count(*), coalesce(sum(total_tokens),0) from public.token_usage_hourly;` 的数值必须**完全相等**（迁移只改键结构，不增删用量数据）。预检每次都会打印 `[PREFLIGHT INFO] hourly_baseline -- row_count=..., total_tokens_sum=...`，务必抄录比对。

按预检 detail 的四种分支逐一处理：

#### 分支 1：`5-column PK` + `PASS ... safe to apply`（未应用过 `20261103` 的正常状态）
无需修复数据。确保按**单个事务**执行 `20261103000000`（用 §2.4 单文件方式或确认 dry-run 干净的 `db push`），跑完核对 `hourly_baseline` 不变、`hourly_pk_state` 变 `6-column PK` PASS。

#### 分支 2：`WARN hourly_pk_state -- project_key column exists while PK is still 5 columns`（列已加、主键还是旧的 5 列）
成因：上次在非原子环境执行 `20261103` 时，`add column` 已提交但后续未完成（或手工加过列）。
预检确认 `project_key is null` 的行数为 **0** 时只是 WARN（注意：若 `project_key` 列加了但部分行是 NULL 且 PK 仍是 5 列，预检会检查 NULL 并报 BLOCK 分支 3——以实际预检输出为准）。
处理：
1. 只读确认：`select count(*) from public.token_usage_hourly where project_key is null;` 应为 `0`。
2. 此状态下重跑完整 `20261103` 文件（`add column if not exists project_key text not null default ''` → `drop constraint token_usage_hourly_pkey`（此时 5 列 PK 仍在，drop 成功）→ `add primary key (user_id, device_id, hour_start, source, model, project_key)`）在 `--single-transaction` 下能干净收敛：
   - **前提**：ledger 中**没有** `20261103000000`（有的话先核对为何列已加而 ledger 已记，按 §4.3 处理）。
   - **必须单事务执行**，跑完核对 `hourly_baseline` 与 ledger，然后 `repair --status applied`（若 SQL Editor 跑的）。

#### 分支 3：`hourly_pk_state: ... project_key is null`（`project_key` 有 NULL 行，报 23502 风险）
成因：上次中断在 `add column`（没带 `not null default ''` 的手工加列）之后。
获批修复（把历史 NULL 归一到 `''` 默认键，**不要删用量行**）：
```sql
update public.token_usage_hourly
set project_key = ''
where project_key is null;
```
修完重跑预检消除该 BLOCK；若同时伴随“无主键”或“孤儿索引”（分支 4），按分支 4 一并收敛后再原子执行 `20261103` 剩余步骤。

#### 分支 4：`hourly_pk_state: an index named token_usage_hourly_pkey exists but does NOT back a constraint`（42P07）或 `token_usage_hourly has NO primary key`（42704）或 `unexpected primary key columns`
成因：上次在 `psql` 不加 `-1` 等**非原子方式**执行 `20261103`：5 列 PK 约束被 drop 掉了，6 列 PK 没建成；或者失败回滚/手工恢复时留下了一个名叫 `token_usage_hourly_pkey` 的普通索引但不是约束；或者主键列集合不是预期的 5 列/6 列。

按顺序做：
1. **先摸清真实状态**（只读）：
   ```sql
   -- 现有约束（含 PK）
   select conname, contype, pg_get_constraintdef(oid) from pg_constraint
   where conrelid = 'public.token_usage_hourly'::regclass;
   -- 所有索引定义（区分 CONSTRAINT 支撑索引与普通索引：普通索引定义里没有 CREATE UNIQUE INDEX ... CONSTRAINT）
   select indexname, indexdef from pg_indexes
   where schemaname = 'public' and tablename = 'token_usage_hourly' order by indexname;
   -- 数据规模与对账基线
   select count(*), coalesce(sum(total_tokens), 0) from public.token_usage_hourly;
   -- 按目标 6 列键检查是否存在重复行（不检查就贸然 add PK 会报 23505）
   select user_id, device_id, hour_start, source, model, project_key, count(*) as c
   from public.token_usage_hourly
   group by 1, 2, 3, 4, 5, 6 having count(*) > 1 limit 20;
   ```
   - 如果 6 列分组存在 `count(*) > 1`：说明中断期间有重复桶写入了，**先停下让操作者决定聚合口径**（last-wins 重算，不可随意相加或乱删），不要强行 `add primary key`。
   - 如果 ledger **已经记录了 `20261103000000`** 但 schema 是这种残缺状态：按 §4.3 先把 ledger 改回 `reverted`（在确认好下面修复脚本会在单事务内完整重建 6 列 PK 之后，或先修 schema 到 6 列 PK 保持 ledger applied——**优先推荐下面一次性把 schema 修到目标 6 列 PK、再按 §4.3/§4.2 原则对齐 ledger 保持 applied，彻底不碰重跑风险**）。

2. **推荐收敛方案（获批后）：在单个事务里直接把表修到目标 6 列 PK 状态（幂等可重入）**，随后保证 ledger 记录 `20261103000000` 为 applied：
   ```sql
   begin;

   -- 1) 确保列存在且无 NULL（NOT NULL 约束由 add primary key 兜底校验）
   alter table public.token_usage_hourly
     add column if not exists project_key text;
   update public.token_usage_hourly
     set project_key = ''
     where project_key is null;

   -- 2) 只在没有“约束支撑的 PK”时才清理占名的普通索引；已有真 PK 约束时不要乱动
   --    注意：下面先 drop 现有同名约束（兼容 5 列旧 PK 名）前先确认它是 pkey 约束
   --    更稳的做法：直接执行下面这段 DO 块，按 pg_constraint 真实状态处理：
   do $$
   declare
     pk_cols text[];
     v_pk_name text;
   begin
     select array_agg(a.attname::text order by u.ord), con.conname
       into pk_cols, v_pk_name
     from pg_constraint con
     join pg_index i on i.indexrelid = con.conindid
     join lateral unnest(i.indkey) with ordinality as u(attnum, ord) on true
     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = u.attnum
     where con.conrelid = 'public.token_usage_hourly'::regclass and con.contype = 'p'
     group by con.conname
     limit 1;

     if pk_cols = array['user_id','device_id','hour_start','source','model','project_key'] then
       -- 已经是目标 6 列 PK：no-op
       return;
     end if;

     -- 删除当前旧 PK 约束（若存在）
     if v_pk_name is not null then
       execute format('alter table public.token_usage_hourly drop constraint %I', v_pk_name);
     end if;

     -- 仅当存在同名“非约束”残留索引时才删（预检已保证同名索引非约束；这里再查 pg_constraint 双重保护）
     if exists (
       select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'token_usage_hourly_pkey' and c.relkind = 'i'
         and not exists (
           select 1 from pg_constraint x
           where x.conindid = c.oid and x.contype = 'p'
         )
     ) then
       execute 'drop index public.token_usage_hourly_pkey';
     end if;

     execute 'alter table public.token_usage_hourly add constraint token_usage_hourly_pkey ' ||
             'primary key (user_id, device_id, hour_start, source, model, project_key)';
   end $$;

   -- 3) 同事务补齐 ledger 记录（若 schema_migrations 表存在）
   insert into supabase_migrations.schema_migrations (version, name)
   select '20261103000000', 'token_hourly_project_key'
   where to_regclass('supabase_migrations.schema_migrations') is not null
   on conflict (version) do nothing;

   commit;
   ```
   （若 ledger 表尚未创建，先按 §4.1 建表再执行本事务，或把最后 INSERT 在表存在后补做。）
3. 提交后**立即验证**：
   - `hourly_baseline` 的 `row_count` 与 `total_tokens_sum` 与修复前完全一致；
   - 预检 `hourly_pk_state` 输出 `6-column PK already includes project_key` 的 PASS，`badge_reset_replay_guard` 与 `ledger_schema_drift` 全部 PASS；
   - `db push --dry-run` / `migration list` 中 `20261103000000` 显示已应用。
4. **绝不**在没确认上述 6 列无重复分组的情况下用“删除重复行”来硬凑主键——那等于丢用量。

### 5.5 `BLOCK sessions_account_level_source`：`token_sessions` 存在账户级来源行

对应迁移：`20261126000000_token_sessions_account_level_freebuff.sql`。
背景：`cursor`、`trae-cn`、`freebuff` 是**账户级来源**（按账号汇总，已在 `token_usage_hourly` 有账户级桶），不属于设备会话表 `token_sessions`。`token_sessions` 建表内联 CHECK 只禁了 `cursor` 与 `trae-cn`（小写比较），漏了 `freebuff`（大小写不敏感 `lower(source)`，所以 `'FreeBuff'` 也会违规）。`20261126` 统一加上 `token_sessions_account_level_source_check`（`lower(source) not in ('cursor','trae-cn','freebuff')`）。

处理步骤（**禁止未经核对就直接 DELETE 数据**）：
1. 先只读统计并抽样（预检已给出 cursor/trae-cn/freebuff 各自条数）：
   ```sql
   select lower(source) as source_lower, count(*) as cnt, min(ended_at), max(ended_at)
   from public.token_sessions
   where lower(source) in ('cursor', 'trae-cn', 'freebuff')
   group by lower(source);

   -- 对照 hourly 是否已有对应账户级桶（account 级来源在 hourly 中的汇总不应因清理 session 元数据而丢失）
   select source, count(*) as bucket_count, sum(total_tokens) as hourly_tokens
   from public.token_usage_hourly
   where lower(source) in ('cursor', 'trae-cn', 'freebuff')
   group by source;
   ```
2. 核对口径：Sessions 列表页只展示设备会话；这些账户级行本来就不该出现在 Sessions 设备维度里，且账户级总量以 `token_usage_hourly` / 账户级来源表为准。把上述统计给用户/操作者确认“仅删除 `token_sessions` 中这 N 行账户级会话元数据，不影响 hourly 用量统计”。
3. 获批修复（**必须按精确条件限定，禁止无条件 delete 全表；建议先包在事务里看 `RETURNING` 或影响行数核对后再 commit**）：

   ```sql
   begin;
   delete from public.token_sessions
   where lower(source) in ('cursor', 'trae-cn', 'freebuff')
   returning source, count(*);
   -- 确认 returning 汇总行数与第 1 步预检统计完全相等后：
   commit;
   ```
   （在 `psql -1 -v ON_ERROR_STOP=1` 或 SQL Editor 单批执行；如行数与预期不符立即 `rollback`。若 SQL Editor 无法交互中断，先跑 `select count(*)` 确认数字、再单独跑 `delete` 并把结果行数与预期比对，DELETE 条件本身已严格限定违规 source。）
4. 重跑预检确认 `sessions_account_level_source` 变 PASS，然后按增量集合差执行 `20261126000000`。升级后再核对 `token_usage_hourly` 的总 tokens 基线与升级前一致。

### 5.6 设备唯一索引与 `token_last4`：`devices_machine_unique`、`devices_active_unique`、`badge_token_last4_length`

#### 5.6a `devices_machine_unique` / `devices_active_unique`

对应索引（`public.token_devices` 上的部分唯一索引，针对活跃设备）：
- `token_devices_machine_unique`：未吊销（`revoked_at is null`）且 `machine_id is not null` 时，同一 `(user_id, machine_id)` 唯一。
- `token_devices_active_unique`：未吊销且 `platform is not null` 时，同一 `(user_id, platform, device_name)` 唯一。

阻塞原因：在索引尚未建成的环境里，同一个用户同一台机器存在多条未吊销记录（或同平台同名多条未吊销）。`create unique index` 遇此报 **`23505`**，整个迁移事务回滚。

**安全原则**：`token_usage_hourly` 等用量行按 `device_id` 外键关联到 `token_devices.id`！**绝对禁止为了建唯一索引直接 DELETE 重复的 `token_devices` 行**——那会级联删掉设备令牌（`token_device_tokens`）或撞外键，丢失设备归属与历史设备令牌关联。

安全收敛顺序：
1. 只读列出每组重复的设备行及其用量归属量：
   ```sql
   select d.id, d.user_id, d.machine_id, d.platform, d.device_name, d.created_at, d.revoked_at,
          (select count(*) from public.token_usage_hourly h where h.device_id = d.id) as hourly_rows
   from public.token_devices d
   where d.revoked_at is null
   order by d.user_id, d.machine_id, d.created_at;
   ```
   （把 `where` 换成精确的目标重复组子查询查看更聚焦。）
2. 获批处置二选一：
   - **优先：吊销多余副本**（软删除 `revoked_at = now()`，保留行与外键，设备下次用配对码重连）：确认哪一行是当前活跃客户端在用的 `id`，把其余同组副本设为吊销：
     ```sql
     update public.token_devices
     set revoked_at = now(), updated_at = clock_timestamp()
     where id in ('<获批的重复副本uuid_1>', '<获批的重复副本uuid_2>')
       and revoked_at is null;
     ```
     吊销后对应旧设备令牌应立即失效，需操作者确认受影响机器重新配对（参见 CLI/配对流程 `docs/cli-contract.md`）。
   - **若确认是同一活跃设备重复注册且用量已合并**：先由操作者确认把多余设备名下的 `token_usage_hourly` 归并到保留设备（注意 `token_usage_hourly` 的 PK 是 `(user_id, device_id, hour_start, source, model, project_key)`，直接 `update device_id` 可能撞 PK——有冲突小时桶必须先按 last-wins/既定对账规则合并），**这一步复杂且高风险，优先选上面的软吊销方案**。
3. 重跑预检直到两项索引检查通过（无重复 BLOCK）。

#### 5.6b `badge_token_last4_length`

对应迁移：`20261101000000` 给旧徽章表 `token_public_badges.token_last4` 加 `char_length(token_last4) = 4`（NULL 允许）的 CHECK。预检只在**列存在且约束尚不存在**时统计违规行。
报 BLOCK 说明有行的 `token_last4` 不是 NULL 且长度不等于 4（比如早期存了完整 token 片段或空串 `''`——注意 `char_length('') = 0 <> 4`）。

```sql
select id, char_length(token_last4) as len, token_last4
from public.token_public_badges
where token_last4 is not null and char_length(token_last4) <> 4;
```
`token_last4` 只是展示用的尾号（用于在 UI 里区分徽章，不能用来恢复完整 token）：
- 如果该行本就不该暴露或不知道尾号：获批后把非法值改为 `NULL`（表示无尾号信息）：
  ```sql
  update public.token_public_badges
  set token_last4 = null
  where token_last4 is not null and char_length(token_last4) <> 4;
  ```
- 若当前库其实已经在新徽章模型（没有 `token_last4` 列）上运行，预检会自动跳过此项（`v_cols = 0`）；若此项报 BLOCK，先确认是不是在旧徽章表环境（结合 §5.1 判断升级顺序）。

### 5.7 其它 WARN / INFO 项的处置口径

| 标识 | 级别 | 是否需要修 | 处理说明 |
| --- | --- | --- | --- |
| `ledger_missing` | WARN | **升级前必须解决（视为升级阻塞）** | 虽然 SQL 只把它归为 WARN，但只要它出现，直接 `db push` 等同于灾难。按 **§4.1** 重建 ledger 并补记已生效版本 |
| `badge_reset_legacy_pending` | WARN | 需业务确认与备份 | 按 **§5.1**：首次升级旧徽章模型前告知 URL 失效后果、备份、获批后执行 |
| `rls_disabled`（部分 `public.token_*` 表未启用 RLS） | WARN | **安全项，建议升级前一并核查** | `AGENTS.md` 硬性约束 6 要求所有 `token_*` 表对 `anon`/`authenticated` 零访问。查 `select tablename, rowsecurity from pg_tables where schemaname='public' and tablename like 'token_%' and not rowsecurity;`；确认是哪次迁移或手工漏开，获批后 `alter table public.<表> enable row level security;`（同时确认没有误加允许 anon/authenticated 的 policy）再升级 |
| `hourly_pk_state` 的 `project_key` 已存在但 5 列 PK（无 NULL 行） | WARN | 升级 `20261103` 前需原子收敛 | 见 §5.4 分支 2；确保在单事务内执行 `20261103000000` |
| `avatars_bucket` | INFO | 仅 demo 库需关注写策略 | demo 库按 §5.8 与 `docs/demo-instance.md` §1 第 5 步核对 avatars 写策略 |

### 5.8 demo 库（`token-usage-demo`）特别检查单

demo 库使用独立 Infisical project `token-usage-demo` 与独立 Supabase 库（`AGENTS.md` 硬性约束 12）：
1. 所有命令跑 demo 时必须显式 `--projectId 7d2b0191-60d8-410b-8944-d9f378e3eb9e`（若走 Infisical CLI）或显式 `--remote=<demo ref>`（**绝不与生产 ref `2bf8bb4f...` 项目环境混用**；Supabase project ref 以 `docs/demo-instance.md` 记录为准，执行前先在 Dashboard 左上角核对项目名是 demo）。
2. demo 库除了跑通用预检，还必须满足 demo 的只读闸门：
   - 应用侧 `TOKEN_USAGE_DEMO=on` 已生效（改环境变量后重启/重新部署才生效，见 `AGENTS.md` 12）；
   - Storage `avatars` 桶上**只有 SELECT 策略**（`public read avatars`），**没有任何 avatars INSERT / UPDATE / DELETE policy**（`docs/demo-instance.md` 第 5 步）：
     ```sql
     select policyname, cmd from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and (policyname like '%avatar%' or (policyname ilike '%avatar%' and cmd <> 'SELECT'));
     ```
     若发现 `user upload own avatar` / `user update own avatar` / `user delete own avatar` 三条策略存在（通常是重放了 `20261024000002_storage_avatars_optional.sql` 或从非 demo 备份恢复了 storage policies），按 `docs/demo-instance.md` §1 第 5 步删掉它们并复测上传头像在 demo 上返回拒绝。
3. demo 库升级流程与 §2.4 相同：先本地预演（§3）→ 预检 0 BLOCK → 集合差增量执行 → 复查 avatars 写策略与 demo 只读模式。

---

## §6 备份、回滚与事故恢复

### 6.1 升级前备份要求（按库重要性与变更风险分级）

- **所有生产迁移**：确认 Supabase Dashboard 最近备份/PITR 恢复点已生成且在保留窗口内；记录升级时间点（精确到分钟与时区）。涉及结构变更（非纯加列 `if not exists`）、CHECK/唯一索引收紧、`20261103`、`20261113` 或任何 `migration repair` 的，**额外做一次手动逻辑备份**：
  ```bash
  # 示例（密码通过环境变量 PGPASSWORD 或 .pgpass 传入，不要写进 argv）
  # --schema-only 备份结构，--data-only 备份数据（按规模选择；也可直接对受影响表做 data-only 备份）
  pg_dump --no-owner --no-privileges --schema=public \
    --file="backup-public-before-$(date +%Y%m%d-%H%M%S).sql" \
    "$BACKUP_SOURCE_DB_URL"
  ```
  备份文件含用户数据，**严禁提交进 Git 仓库**，放在操作者本地受控目录，用完按数据保留规范清理。
- **ledger 单独备份**（每次 `migration repair` 之前必做）：
  ```sql
  -- SQL Editor 导出或在本地用 psql \copy 导出为 CSV 存档
  copy (select * from supabase_migrations.schema_migrations order by version)
  to stdout with (format csv, header true);
  ```
- **demo 库**：虽是演示库，同样先确认备份再跑迁移，避免损坏公开演示实例数据。

### 6.2 代码回滚 vs 数据库回滚（`launch-runbook.md` 的正确姿势）

**默认原则：数据库迁移“前滚修复（roll forward）”优先，代码回滚需先核对新旧代码对当前 DB schema 的兼容性；不要本能地回滚数据库结构。**

为什么数据库不能随意“撤销迁移”：
1. `supabase migration repair --status reverted` **不撤销 schema**，只是把账本里的记录抹掉让下次重跑——如果 schema 已经变了，重跑往往会失败（`42704`/`42P07`/`23505`）或触发破坏（`20261113` DROP 表）。**它是重跑工具，不是回滚工具。**
2. 已经执行的迁移对新旧代码的影响要看具体列与约束：
   - **纯增量加列、加索引、加 `create or replace` 兼容 RPC**：通常对旧版本应用**向后兼容**，直接 `git revert` 回滚 Vercel/部署代码即可，数据库保持新结构不动（这也是 `docs/launch-runbook.md` 原来说“迁移不回滚”成立的那部分场景）。
   - **收紧 CHECK / 加唯一索引 / 把 `project_key` 加进主键 / revoke 表权限**：**不一定向后兼容**：
     - 旧版代码若写入超过 30/20 字符的名称，在新 CHECK 下会被拒绝（23514）；
     - 旧版代码若按旧 upsert `onConflict` 列（不含 `project_key`）写 `token_usage_hourly`，Postgres 会报 `42P10 there is no unique or exclusion constraint matching the ON CONFLICT specification`——**上线 `20261103` 后把代码回滚到不感知 `project_key` 的旧版会导致用量上报失败！**
     - 收紧 GRANT（如 `20261201000000` revoke 某些表权限）可能阻断旧代码直读路径（若旧代码用了 service-role 以外的角色）。
   - 所以代码回滚前必须查该版本对账的 `docs/rewrite-plan.md` §3 与本次迁移差异；涉及这类不向后兼容变更时，**优先前滚发修复版代码**。

确需把数据库回退到升级前状态的三种正规途径（按优先级）：
1. **平台 PITR / 备份恢复到新实例后切换（首选，最安全）**：恢复到升级前的恢复点，在隔离环境跑预检和冒烟测试，确认数据时间点与停机写入窗口方案后切换连接串/域名；应用代码同时回滚到与恢复点 schema 匹配的版本。**恢复实例的 ledger 状态以恢复点为准，恢复完成后先查 ledger 再决定后续升级步骤。**
2. **经评审编写的逆向补偿迁移（前滚式“回退脚本”）**：为该变更写一个新的带时间戳的前滚迁移，把列/约束改回兼容状态（如把 `project_key` 从主键撤出并恢复 5 列主键前，先验证恢复后键无冲突），走正常预检、预演、审批流程执行。**绝不靠手工把 ledger `reverted` 来“假装回滚”。**
3. **从未执行过该迁移的全新备份恢复**：若演练库只是本地一次性库，直接销毁重建（§3），不要在原库上拼凑撤销。

### 6.3 事故恢复演练建议（每季度或大版本前）

在本地 `supabase/postgres` 一次性实例（非生产）演练一次完整闭环：
1. 用场景 A 建全量库 → 用 `pg_dump` 逻辑备份。
2. 人为制造 §4/§5 各一种典型事故（如模拟中断丢 `hourly` PK、手动删掉 ledger 中 `20261113000000` 一行、插入一条超长 `display_name`）。
3. 跑 §2.1 `preflight-migrations.mjs --remote-url/--remote` 确认它**准确报出对应 `check_id` 并非零退出**（注意：`--remote` 拒绝非池化/非 20 位 ref 的本地 URL，本地预演预检逻辑可直接用 `psql -1 -f supabase/checks/pre-migration-preflight.sql` 对本机演练库执行）。
4. 按本手册对应章节修复，直到预检输出 `ALL CHECKS PASSED`、ledger 与 schema 完全一致、对账基线不变。

---

## 附：常用脚本与测试索引

| 文件 | 作用 | 安全性 |
| --- | --- | --- |
| `supabase/checks/pre-migration-preflight.sql` | 14+ 项只读检查，`P0001` 汇总阻断，纯 SELECT / `DO` 块零写入 | 只读；可在生产、demo、本地跑 |
| `scripts/admin/preflight-migrations.mjs` | 通过 `supabase db query --log-level info --yes --remote=<目标>` 跑上述 SQL（不带 `--read-only`，见 §2.1） | 只读由 SQL 本身保证（CI 断言无 DDL/DML）；强制显式目标，不传 `--password`，输出自动脱敏；`--print-command` 零连接 |
| `scripts/admin/migration-rehearsal.mjs` | 计算迁移集合差并在本地一次性库按 Pass 1 → seed → 预期失败 → cleanup → Pass 2 → verify → Pass 3 演练 | 拒绝一切非 loopback host 与池化用户名；`--yes` 才写；`20261113000000` 默认永不进增量 |
| `scripts/ci/migration-safety.test.mjs` | `node:test` 单测：校验迁移前缀/危险语句事实、预检只读性、目标守卫、参数解析、集合差与 CLI 拒绝非本地库 | 纯本地测试，不连任何数据库；纳入 CI `test:ci` |
