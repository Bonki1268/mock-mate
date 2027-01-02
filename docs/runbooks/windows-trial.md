# 在 Windows Server 上試用 MockMate

這份給第一次管理 Windows 伺服器的人，適合 5 到 10 人試用。正式上線請改用 Linux，照[維運手冊](operations.md)部署。

需要：Windows Server 2019 以上、系統管理員權限、C 槽至少 10 GB 空間、Edge 或 Chrome（系統不支援 Internet Explorer）。要讓別人連進來，還需要一個已經設好網域和 HTTPS 憑證的 IIS 網站。

## 1. 下載並安裝

1. 在伺服器的瀏覽器開啟 `github.com/Bonki1268/mock-mate`，按綠色的 **Code**，再按 **Download ZIP**。
2. 在下載的檔案上按右鍵，選 **解壓縮全部**。不要直接在 ZIP 裡執行。
3. 打開解壓縮後的資料夾，進入 `deploy`，再進入 `windows`。
4. 在 `install`（類型是「Windows 命令指令碼」）上點兩下。Windows 顯示藍色警告時，按 **其他資訊**，再按 **仍要執行**；詢問是否允許變更時按 **是**。
5. 輸入第一位管理員的信箱，按 Enter。
6. 等 10 到 20 分鐘，看到綠色的「完成」為止。中途不要關視窗。

腳本會先檢查連接埠、別的 PostgreSQL 和下載站連線，有問題就停下來說明，不會改動別的程式。

所有東西都放在 `C:\MockMate`，一般使用者打不開。

## 2. 第一次登入

安裝結束時瀏覽器會自動開啟設定密碼的網頁。設好後用信箱和密碼登入，網址是 `http://localhost:3000`。這時只有伺服器本身連得到。

- 沒有自動開啟，就複製視窗裡的綠色網址，貼到 Edge 或 Chrome。
- 連結 24 小時內有效。過期了就執行同一個資料夾的 `create-admin`，輸入同一個信箱，會換一個新連結。
- 系統要有兩位超級管理員。用 `create-admin` 再建立第二位。

接著在後台建立系所，填 AI 金鑰和寄信設定，見[管理員操作手冊](../admin-manual.md)。

**把 `C:\MockMate\config\mockmate.env` 裡的 `APP_SECRET` 另外存進密碼管理工具。** 備份檔不包含它；遺失的話，後台存的 AI 金鑰和信箱密碼會解不開。

## 3. 接上正式網址

本機測試沒問題後再做。IIS 網站的根目錄預設是 `C:\interview`。

1. 執行 `connect-iis`。
2. 輸入網域，例如 `interview.example.edu`，按 Enter。IIS 已經設定主機名稱時，直接按 Enter 就好。
3. 看到「完成」後，用手機關掉 Wi-Fi，開啟網址並登入。

之後一律用正式網址登入，`http://localhost:3000` 不能再登入。

第一次執行會安裝微軟的 URL Rewrite 和 Application Request Routing，IIS 可能中斷幾秒。根目錄不是 `C:\interview` 時，以系統管理員身分開啟 PowerShell，在 `deploy\windows` 資料夾執行：

```powershell
powershell -ExecutionPolicy Bypass -File connect-iis.ps1 -SiteRoot D:\other
```

它改了這些 IIS 設定，都只限這一個網站：

| 位置 | 內容 |
| --- | --- |
| 網站根目錄的 `web.config` | HTTP 轉 HTTPS、轉送到 `127.0.0.1:3000`。原本有這個檔案的話，會先備份到 `C:\MockMate\backups` |
| 伺服器設定裡這個網站的 `proxy` | 允許轉送、傳遞真實 IP、關閉快取 |
| 伺服器設定裡這個網站的 `allowedServerVariables` | 允許設定 `X-Forwarded-Proto` |

繫結、憑證、應用程式集區和別的網站都不會動。每次執行前會備份整份 IIS 設定，名稱是 `MockMate-日期時間`。用系統管理員的命令提示字元執行 `%windir%\system32\inetsrv\appcmd list backup` 可以看到清單。`appcmd restore backup "名稱"` 會把**所有網站**退回當時的設定，只在其他方法都沒用時才用。

## 4. 怎麼看是否正常

- 在伺服器開啟 `http://localhost:3000/api/health`，看到 `{"ok":true}` 就是網站和資料庫正常。
- 按開始，輸入「服務」並開啟。**MockMate 網站**、**MockMate 背景工作**、**MockMate 資料庫** 都要是「執行中」。沒有執行的話，按右鍵選 **啟動**。重開機後會自動啟動。
- 登入後台看「系統狀態」，這裡有 AI、備份和空間。
- 記錄檔在 `C:\MockMate\logs`。安裝的問題看 `setup.log`，網站的問題看 `MockMateWeb` 開頭的檔案，出題、評分和寄信看 `MockMateWorker` 開頭的檔案。檔案太大會自動換新，舊的會刪掉。

## 5. 更新

重新下載 ZIP，解壓縮到新的資料夾，再執行一次 `install`。

資料、密碼和正式網址都會保留。新版建置好才會停止舊版，網站中斷約一分鐘。更新前會自動備份，檔名是 `before-update` 開頭。請避開上課時間。

## 6. 備份與還原

每天凌晨 3 點自動備份到 `C:\MockMate\backups`，後台「系統狀態」也能手動備份和下載。備份和系統在同一台機器，請定期下載一份放到別處，或在後台設定異地備份。

還原：

1. 備份檔不在 `C:\MockMate\backups` 的話，先複製進去。
2. 執行 `restore`，輸入要還原的號碼，再輸入 `RESTORE`。
3. 看到「還原完成」後登入檢查。

**備份之後的資料都會從系統消失。** 還原前會再自動備份一次，檔名是 `before-restore` 開頭；選錯了就再還原那一份。還原後 2 小時內可能不能手動備份，這是正常的。

## 7. 移除

執行 `uninstall`，輸入 `YES`。預設保留資料庫、備份和設定，之後再執行 `install` 就能接著用。要全部刪除，在第二個問題輸入 `DELETE`；刪了就救不回來。

IIS 會還原成接上之前的樣子。微軟的 URL Rewrite、Application Request Routing 和 Visual C++ 元件會留著，因為別的程式可能也在用；確定不需要時，到「設定」的「應用程式」移除。
