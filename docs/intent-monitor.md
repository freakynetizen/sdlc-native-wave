# Intent: Biết đồng nghiệp đã làm gì với wave, mất bao lâu và tốn bao nhiêu
Status: approved v3 (2026-12-24 09:10, người yêu cầu: "ok")

**Cần bạn:** không cần làm gì thêm. 5 điều chúng tôi giả định đã được duyệt cùng trang này.

## Vấn đề
Mỗi người trong nhóm làm việc với Claude Code trên máy của mình. Mỗi lần làm việc được ghi lại thành một phiên. Một số phiên làm theo wave, tức quy trình của nhóm đi từ yêu cầu tới bài học.
Hiện nay phiên chỉ nằm trên máy của người chạy.¹ **Chưa ai đếm được bao nhiêu phiên dùng wave.**²
Ví dụ, An vừa làm xong một thay đổi bằng wave. Bình muốn biết An đã làm gì, mất bao lâu và rút ra bài học gì. Hiện nay Bình phải hỏi An, còn An cũng không có sẵn số liệu.³
Người yêu cầu muốn *"xem được các session mà người khác đã chạy nếu người đó cho phép"*.⁴
Làm đúng như vậy vẫn có thể hỏng. An để máy chờ qua đêm rồi sáng mới trả lời Claude. Nếu tính cả đêm đó, **số giờ sẽ sai và nhóm hiểu nhầm là wave chậm**.⁵

## Kết quả mong muốn
Trước mắt, **nhóm đếm được số phiên dùng wave** của những người đã chia sẻ.⁶
Khi An đã chia sẻ, Bình xem một phiên wave của An và thấy:⁷
- An đã làm gì.
- Thời gian làm thật, bằng tổng thời gian trừ thời gian chờ người trả lời.
- Số prompt An đã gửi và số token đã dùng.
- Các agent đã trao đổi với nhau thế nào.
- Bài học rút ra.

Coi là xong khi số phiên đếm được và số liệu của một phiên khớp với kết quả đếm tay. Yêu cầu chưa nêu thời hạn hoàn thành.⁸

## Hành trình
- Bắt đầu: An đang dùng Claude Code trong cửa sổ dòng lệnh⁹
- Việc cần làm: An bật chia sẻ cho Bình một lần
- Kết thúc: Bình gõ lệnh để xem số liệu các phiên wave của An, cho tới khi An tắt chia sẻ

## Người và hệ thống bị ảnh hưởng
- Người chia sẻ: sau này không phải chọn từng phiên, nhưng phiên wave mới cũng tự được chia sẻ.
- Bộ phận IT: sau này phải giữ một chỗ chung trong mạng công ty cho nhóm.

## Ràng buộc
### Đã chốt (chữ nghiêng là lời người yêu cầu)
- *"Dùng quyền windows để xem, không cần đăng nhập, không cần vai trò nữa"*.¹⁰
- Chia sẻ theo người. Người được chia sẻ xem được *"tất cả các session dùng wave cho đến khi tắt share"*.¹¹
- Phiên không dùng wave không được chia sẻ.¹²
- **Token, mật khẩu và thông tin nhạy cảm tương tự phải được che.**¹³
- **Số liệu xem được bằng dòng lệnh**, dùng cùng Claude Code. Cách chia sẻ thì *"dùng gì cũng được"*.¹⁴
- Dùng được trong mạng nội bộ chỉ mở các địa chỉ đã được duyệt.¹⁵
- Không ai tự nhận là người khác được.¹⁶

### Chúng tôi đang giả định, bạn sửa được
- 🔴 **Che tự động có thể bỏ sót, và người xem sẽ đọc được phần bị sót.** Mật khẩu viết lẫn trong câu thường khó nhận ra nhất.¹⁷
- Ai có tài khoản Windows của công ty cũng dùng được, **không còn danh sách cho phép**. Họ chỉ thấy phiên của người đã chia sẻ cho mình.¹⁸
- Bật chia sẻ thì **các phiên wave đã chạy trước đó cũng xem được**.¹⁹
- Hội thoại đã che vẫn xem được trên trang web. Dòng lệnh chỉ hiện số liệu.²⁰
- IT đã duyệt, hoặc sẽ duyệt, các địa chỉ mà Claude Code cần.²¹

### Không làm trong lần này
- Chạy Claude từ trang theo dõi.²²
- Chia sẻ riêng một phiên, hoặc giấu riêng một phiên wave khi đang bật chia sẻ.²³

## Câu hỏi mở
Không có.

## Ghi chú cho agent
Người duyệt không cần đọc phần này. Mỗi dòng nói câu mang số đó thuộc loại nào và lấy từ đâu, không thêm ý mới. Nguồn là lời người yêu cầu ngày 24/12/2026 và mã trên nhánh `monitor`; không có raw.md hay discovery.md. "Góp ý v1" là lời người yêu cầu sau khi đọc bản nháp v1; "Trả lời v2" là câu trả lời cho ba câu hỏi của bản v2. Bản thử đã làm theo v3, chưa chạy trên Windows thật.

| Số | Loại | Chi tiết | Nguồn |
|---|---|---|---|
| 1 | Hiện trạng | Phiên lưu ở `~/.claude/projects/<dự án>/<mã phiên>.jsonl` | tools/monitor-transcript.ts (`ownDir`, `scan`) |
| 2 | Hiện trạng | Lúc viết trang này bản thử nhận ra phiên wave qua `.wave/touched.log` nhưng chưa đếm; bản làm theo v3 đã đếm | tools/monitor-wave.ts (`wavesOf`) |
| 3 | X | Tên và tình huống là ví dụ; "Về mục đích thì bình chỉ cần biết an đã làm gì thôi" | Góp ý v1 |
| 4 | Y-1 · fixed | "người này có thể xem được các session mà người khác đã chạy nếu người đó cho phép" | Yêu cầu đầu tiên |
| 5 | Phản ví dụ | "tổng thời gian thực hiện - thời gian chờ phản hồi", hiểu là chờ người dùng trả lời | Góp ý v1 |
| 6 | Kết quả | "mục tiêu ngắn hạn là đếm các session dùng wave"; đếm "trên những người đã chia sẻ" | Góp ý v1; Trả lời v2, câu 1 |
| 7 | Kết quả | "số lượng prompt của người dùng, làm tốn bao nhiêu token, agent trao đổi với nhau thế nào, bài học". Thời gian, prompt và token đọc được từ phiên (một câu trả lời có thể ghi `usage` nhiều dòng, phải lọc theo mã tin); trao đổi của agent ở thư mục `subagents/`; bài học ở retro.md của wave, chỉ có khi wave đã tới bước đó | Góp ý v1; file phiên trên máy này; tools/monitor-wave.ts; src/wave-cost.ts (đã tính token theo từng vai) |
| 8 | Kết quả | Phép kiểm do chúng tôi đề xuất, người yêu cầu chưa nêu | Suy ra từ ghi chú 6 và 7 |
| 9 | Điểm vào | "dùng CLI để kết hợp claude code CLI" | Góp ý v1 |
| 10 | Ràng buộc | Thay danh sách cho phép, hai vai trò và quản lý đầu tiên của v1. Tên Windows vẫn là cách biết ai đang xem | Góp ý v1; yêu cầu về đăng nhập |
| 11 | Ràng buộc | "nếu 1 người đã share cho người A thì người A xem được tất cả các session dùng wave cho đến khi tắt share"; thay cách chọn từng phiên của v1 | Góp ý v1 |
| 12 | Ràng buộc | Phạm vi chia sẻ chỉ nêu "các session dùng wave" | Góp ý v1 |
| 13 | Ràng buộc | "có che thông tin nhạy cảm vd: token, pass, ..."; token ở đây là khóa truy cập, khác token đã dùng ở ghi chú 7 | Góp ý v1 |
| 14 | Ràng buộc | "dùng CLI để kết hợp claude code CLI"; "Chỉ cần khi muốn xem số liệu thôi, còn chia sẻ thì dùng gì cũng được" | Góp ý v1; Trả lời v2, câu 2 |
| 15 | Ràng buộc | "công ty tôi dùng mạng local k vào được mạng"; đường tới Claude: "whitelist", hiểu là mạng chỉ mở các địa chỉ được duyệt | Yêu cầu về cài đặt; Trả lời v2, câu 3 |
| 16 | Ràng buộc | "không tin tên người dùng do trình duyệt hay máy khác tự gửi" | Yêu cầu về đăng nhập |
| 17 | LEAD | Nên che trên máy người chia sẻ, trước khi gửi đi | Suy ra từ ghi chú 13 |
| 18 | LEAD | Không còn vai trò thì không có ai giữ danh sách | Suy ra từ ghi chú 10 |
| 19 | LEAD | "tất cả" hiểu là gồm cả phiên cũ | Suy ra từ ghi chú 11 |
| 20 | LEAD | v1 đã chọn "Toàn bộ session"; góp ý v1 không nói bỏ hội thoại; dòng lệnh chỉ cần cho số liệu | Trả lời câu hỏi về mức hiển thị; Trả lời v2, câu 2 |
| 21 | LEAD | Chưa rõ đã được duyệt hay chưa; IT xác nhận trước khi cài | Suy ra từ ghi chú 15 |
| 22 | Y-2 · none | "người dùng có thể thực thi được trên đó"; sau đó chọn "Chỉ theo dõi" | Yêu cầu đầu tiên; trả lời câu hỏi về thực thi |
| 23 | Ràng buộc | Hệ quả của ghi chú 11 | Góp ý v1 |
