# Cài Session Monitor trên Windows

Hướng dẫn này dành cho người không chuyên kỹ thuật. Làm lần lượt từ trên xuống. Phần A làm **một lần** trên máy chủ. Phần C mỗi người tự làm trên máy của mình.

**Monitor dùng để làm gì?** Để biết có bao nhiêu phiên Claude Code dùng wave, và mỗi phiên đã làm gì, mất bao lâu, tốn bao nhiêu token. Bạn chỉ thấy phiên của người đã chia sẻ cho mình. Monitor nhận ra bạn qua tài khoản Windows đang dùng, nên không có mật khẩu riêng.

`TENCONGTY` trong hướng dẫn này là tên domain của công ty bạn. Hãy thay bằng tên thật.

## Cần có trước khi bắt đầu

| Cần gì | Hỏi ai |
|---|---|
| Một máy Windows Server 2016 trở lên, hoặc Windows 10/11 Pro, **đã vào domain công ty** và luôn bật | IT |
| Tài khoản có quyền Administrator trên máy đó | IT |
| **Địa chỉ** để mọi người mở, ví dụ `monitor.congty.local`, đã trỏ về máy đó | IT |
| **Chứng chỉ HTTPS** cho đúng địa chỉ trên, đã cài vào máy chủ (Local Machine, mục Personal) | IT |
| File cài Node.js bản LTS cho Windows (đuôi `.msi`), tải ở nodejs.org bằng máy có internet | Tự tải |
| File `session-monitor-windows.zip` | Người phụ trách monitor |

Bạn có thể gửi nguyên bảng này cho IT. Máy chủ không cần internet.

> **Chưa có chứng chỉ?** Vẫn cài thử được, nhưng nội dung session đi qua mạng ở dạng người khác có thể đọc được. Đừng dùng cho công việc thật khi chưa có chứng chỉ.

## A. Cài máy chủ

1. Chép file `.msi` của Node.js và file `session-monitor-windows.zip` vào máy chủ.
2. Bấm đúp file `.msi`, bấm **Next** tới hết và giữ nguyên mọi lựa chọn.
3. Bấm chuột phải vào `session-monitor-windows.zip`, chọn **Properties**. Nếu có ô **Unblock** thì đánh dấu rồi bấm **OK**.
4. Bấm chuột phải lần nữa, chọn **Extract All**, rồi mở thư mục `session-monitor` vừa giải nén.
5. Bấm chuột phải vào **1 - Cai may chu**, chọn **Run as administrator**, rồi chọn **Yes**.
6. Trả lời các câu hỏi trên cửa sổ hiện ra:
   - **Tên domain:** phần đứng trước dấu `\` khi đăng nhập Windows. Thường chỉ cần Enter để dùng tên được gợi ý.
   - **Địa chỉ:** gõ địa chỉ IT đã cho, không gồm `https://`.
   - **Chứng chỉ:** gõ số đứng trước chứng chỉ có đúng địa chỉ đó.
7. Chờ tới khi có chữ **CÀI XONG** màu xanh. Có thể mất vài phút.

Nếu hiện **CHƯA CÀI XONG** màu đỏ, đọc dòng đó, sửa theo rồi chạy lại từ bước 5. Chạy lại nhiều lần không làm mất dữ liệu.

## B. Kiểm tra trước khi mở cho cả nhóm

Làm trên **một máy khác**, không phải máy chủ. Windows thường chặn việc tự đăng nhập từ chính máy chủ.

1. Đăng nhập Windows bằng tài khoản công ty như mọi ngày.
2. Mở Edge hoặc Chrome và gõ địa chỉ monitor. Góc trên phải phải hiện đúng tên đăng nhập của bạn.
3. Làm phần C trên máy của một người có phiên dùng wave, rồi thử với **ba người**:
   - Người thứ nhất chia sẻ cho người thứ hai. Người thứ hai phải xem được.
   - Người thứ ba mở monitor phải **không** thấy phiên đó.
   - Người thứ nhất tắt chia sẻ. Người thứ hai phải mất quyền xem.

Không có danh sách người dùng và không có vai trò. Ai có tài khoản `TENCONGTY` cũng mở được monitor, nhưng chỉ thấy phiên đã chia sẻ cho mình.

## C. Cài trên máy mỗi người

Cần cài nếu bạn muốn **chia sẻ**, hoặc muốn xem số liệu bằng **dòng lệnh**. Chỉ xem trên trang web thì không cần cài.

1. Trên máy chủ, sau khi phần A xong, chép thư mục `may-nguoi-dung` (nằm trong thư mục đã giải nén) cho mọi người, ví dụ qua ổ đĩa chung.
2. Trên máy mình, bấm đúp **Cai dat** trong thư mục đó. **Không** chọn Run as administrator.
3. Chờ chữ **CÀI XONG**. Trên màn hình nền có biểu tượng **Chia sẻ session Claude**.
4. Đóng các cửa sổ dòng lệnh đang mở rồi mở lại, để Windows nhận ra lệnh `session-monitor`.

Máy cần có Node.js bản 20 trở lên. Nếu thiếu, cửa sổ cài sẽ báo.

## D. Dùng hằng ngày

**Xem số liệu bằng dòng lệnh**

| Gõ | Để |
|---|---|
| `session-monitor` | Đếm phiên dùng wave theo từng người đã chia sẻ với bạn, và liệt kê các phiên gần nhất |
| `session-monitor show <mã>` | Xem một phiên: đã làm gì, thời gian, số prompt, số token, agent trao đổi, bài học |
| `session-monitor share <tên>` | Cho một người xem mọi phiên wave của bạn |
| `session-monitor stop <tên>` | Ngừng chia sẻ với người đó |

Trong Claude Code, gõ dấu `!` trước lệnh, ví dụ `! session-monitor`. Khi chia sẻ ở đó thì thêm `--yes`, vì không có chỗ để hỏi lại. Lưu ý: kết quả của lệnh gõ trong Claude Code cũng được gửi tới Claude.

**Chia sẻ:** bấm đúp **Chia sẻ session Claude**, gõ tên đăng nhập Windows của người được xem (không cần phần `TENCONGTY\`), rồi gõ **C** để đồng ý. Hoặc bấm **Chia sẻ** trên trang monitor. Hãy đọc kỹ tên trước khi đồng ý, vì monitor không biết bạn có gõ nhầm sang người khác không.

- Người đó xem được **mọi** phiên dùng wave của bạn, cả phiên cũ còn trên máy và phiên sau này, cho tới khi bạn tắt. Phiên không dùng wave không được gửi đi.
- Phần mới tự gửi lên khoảng một phút một lần khi máy bạn đang bật.
- **Mật khẩu, token và khóa được che ngay trên máy bạn, trước khi gửi.** Việc che có thể sót, nhất là mật khẩu viết lẫn trong câu. Dữ liệu khách hàng không được che. Hình không được gửi, vì không che được.
- **Xóa phiên trên máy bạn không xóa bản đã gửi.** Claude Code cũng tự xóa phiên cũ trên máy sau một thời gian. Trong cả hai trường hợp, người được chia sẻ vẫn xem được bản trên máy chủ. Muốn xóa ở đó, hãy tắt chia sẻ với tất cả mọi người, rồi bật lại nếu cần. Khi bật lại, chỉ phiên còn trên máy được gửi.

**Ngừng chia sẻ:** bấm **Chia sẻ** trên trang monitor rồi bấm **Tắt**, hoặc dùng `session-monitor stop <tên>`. Khi không còn ai được xem, bản trên máy chủ bị xóa. Bản gốc trên máy bạn vẫn còn.

**Số liệu được tính thế nào**
- **Thời gian làm** là từ tin nhắn đầu đến tin nhắn cuối, trừ lúc Claude đã dừng và chờ bạn. Lúc agent phụ còn chạy thì vẫn tính là làm.
- Thời gian chờ bạn bấm cho phép chạy một lệnh **không tách ra được**, nên nằm trong thời gian làm.
- **Token** gồm cả agent phụ. Phần lớn thường là token đọc lại từ bộ nhớ đệm, nên được ghi riêng.
- **Bài học** có khi wave đã tới bước rút bài học.
- **Phiên dùng wave** là phiên đã ghi file vào thư mục của một wave bằng Claude Code.

## E. Khi gặp lỗi

| Bạn thấy | Làm gì |
|---|---|
| Trình duyệt hỏi tên và mật khẩu | Gõ `TENCONGTY\tên của bạn` và mật khẩu Windows. Để không bị hỏi nữa, nhờ IT thêm địa chỉ monitor vào vùng **Local intranet** |
| Vẫn hỏi mật khẩu khi mở **trên chính máy chủ** | Bình thường. Mở từ máy khác |
| Gõ `session-monitor` thì báo không tìm thấy lệnh | Mở cửa sổ dòng lệnh mới. Vẫn lỗi thì chạy lại **Cai dat** và đọc dòng màu vàng |
| "Chưa có ai chia sẻ với bạn" | Nhờ người đó chia sẻ, và kiểm tra họ gõ đúng tên đăng nhập của bạn |
| Đã bật chia sẻ mà người kia thấy 0 phiên | Máy của người chia sẻ phải làm phần C và đang bật. Chỉ phiên dùng wave mới hiện |
| "Tài khoản … không thuộc domain TENCONGTY" | Bạn đang đăng nhập Windows bằng tài khoản khác. Đăng nhập lại bằng tài khoản công ty |
| "Địa chỉ không được phép" | Mở đúng địa chỉ đã gõ lúc cài, không dùng số IP hay tên khác |
| "Monitor chưa chạy trên máy chủ" | Chờ một phút, monitor tự chạy lại. Vẫn lỗi thì khởi động lại máy chủ |
| Trình duyệt báo trang không an toàn | Chứng chỉ sai địa chỉ hoặc hết hạn. Gửi ảnh màn hình cho IT |
| "Không kết nối được" khi chia sẻ | Kiểm tra máy có vào được địa chỉ monitor bằng trình duyệt không |
| Cửa sổ cài báo script bị chặn | Chính sách công ty chặn PowerShell. Gửi thư mục cài cho IT nhờ chạy |

Nhật ký lỗi cho IT: `C:\ProgramData\SessionMonitor\data\monitor.log` trên máy chủ, và `%LOCALAPPDATA%\SessionMonitor\share.log` trên máy người dùng.

## F. Cập nhật, sao lưu, gỡ

- **Cập nhật:** giải nén bản mới và làm lại phần A từ bước 5. Dữ liệu giữ nguyên. Sau đó chép lại thư mục `may-nguoi-dung` cho mọi người cài lại.
- **Sao lưu:** thư mục `C:\ProgramData\SessionMonitor`. Bản sao chứa nội dung session nên cũng phải được bảo vệ.
- **Gỡ khỏi máy chủ:** chạy **Go may chu** bằng quyền Administrator. **Gỡ khỏi máy mình:** chạy **Go cai dat**.

## G. Dành cho IT

- IIS xác thực bằng Windows Authentication, tắt Anonymous. `MonitorProxy.cs` xóa các header do trình duyệt gửi, gắn tên tài khoản cùng một khóa ngẫu nhiên, rồi chuyển tới `127.0.0.1:4477`. Monitor từ chối mọi kết nối thiếu khóa. Cổng 4477 không mở ra mạng.
- Monitor chạy bằng Scheduled Task `SessionMonitor` với tài khoản LOCAL SERVICE. Chỉ SYSTEM, Administrators và LOCAL SERVICE đọc được dữ liệu. **LOCAL SERVICE là tài khoản dùng chung**, nên không đặt monitor trên máy chạy dịch vụ không tin cậy. Quản trị viên của máy chủ đọc được mọi phiên đã gửi lên.
- **Người nghỉ việc:** khóa tài khoản Windows là họ không vào được nữa. Để xóa phiên họ đã gửi, xóa thư mục `C:\ProgramData\SessionMonitor\data\uploads\u-<tên>` và mọi chỗ có tên đó trong `shares.json` ở cùng thư mục `data`. Hãy làm việc này trước khi cấp lại tên đó cho người khác.
- Tường lửa chỉ mở cổng 443 (hoặc 80 khi không có HTTPS) cho mạng Domain.
- Địa chỉ khác tên máy chủ thì cần SPN cho Kerberos. Không có SPN, Windows thường chuyển sang NTLM. Nếu công ty đã tắt NTLM, hãy đăng ký SPN.
- Claude Code trên máy người dùng vẫn cần đường mạng tới dịch vụ Claude, nên các địa chỉ đó phải nằm trong danh sách được mở. Monitor không thay cho đường đó.
