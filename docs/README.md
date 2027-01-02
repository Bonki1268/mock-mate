# Mock Mate 文件

大四畢業生模擬面試系統的規格文件，建議依序閱讀。

| # | 文件 | 內容 |
| --- | --- | --- |
| 1 | [PRD](01-PRD.md) | 每個功能做什麼，需求編號（ACC、JOB、INT、SCO、SEC、ADM 等）由此定義 |
| 2 | [TRD](02-TRD.md) | 技術組合（Next.js + React + TypeScript + PostgreSQL）、架構、AI 呼叫層、API |
| 3 | [App Flow](03-App-Flow.md) | 頁面與路徑、學生流程、管理員常用流程 |
| 4 | [UI / UX Design Brief](04-UI-UX-Design-Brief.md) | 配色、字體、元件、主要畫面 |
| 5 | [Backend Schema](05-Backend-Schema.md) | 登入流程、28 張資料表、欄位與關聯 |
| 6 | [Implementation Plan](06-Implementation-Plan.md) | 10 個開發階段、工作清單、交付清單、風險 |

交付時另外附上：

| 文件 | 給誰 | 內容 |
| --- | --- | --- |
| [管理員操作手冊](admin-manual.md) | 系所管理員、超級管理員 | 後台每個功能怎麼用、每個設定欄位的意思 |
| [工程師維運手冊](runbooks/operations.md) | 校內負責伺服器的人 | 發版、首次部署、更新與回復、備份與還原、金鑰更換、疑難排解 |
| [在 Windows Server 上試用](runbooks/windows-trial.md) | 第一次管理 Windows 伺服器的人 | 不用 Docker 的小規模試用：安裝、接 IIS、更新、還原、移除 |
| [還原演練紀錄](runbooks/restore-drill-2026-12.md) | 校內負責伺服器的人 | 一次實際的備份還原演練：指令、耗時、比對結果與限制 |
| [測試報告](test-report.md) | 驗收的人 | 測試結果、權限矩陣、注入測試集 |

系統宗旨：交付後由管理者在後台自行維運，不需要找工程師。
