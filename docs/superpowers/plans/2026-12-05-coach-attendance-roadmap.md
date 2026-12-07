# Kế hoạch hoàn thiện hệ thống chấm công huấn luyện viên

Trung tâm có thể phân công nhiều HLV vào một ca, ghi nhận và duyệt công riêng từng người, chốt kỳ lương và đối soát được từng khoản thanh toán với sổ quỹ. Lộ trình giữ Next.js, Supabase và các màn hình hiện có, đồng thời chuyển dữ liệu công và lương sang cấp HLV-ca.

[Báo cáo rà soát và bằng chứng trong mã nguồn](../../architecture/2026-12-05-coach-attendance-audit.md)

## Lộ trình và mốc bàn giao

| Đợt | Kết quả bàn giao | Ưu tiên và phụ thuộc | Ước tính |
| --- | --- | --- | --- |
| 0. Dựng môi trường và siết đường ghi | Staging dựng lại được, máy CI chạy kiểm tra, quyền và dependency trọng yếu được xử lý | P0, bắt đầu ngay | 4–6 ngày |
| 1. Định danh ca và phân công | Hai ca cùng lớp trong ngày hoạt động độc lập. Thay HLV và đổi lịch có lịch sử. | P0, sau khi có staging ở đợt 0 | 6–9 ngày |
| 2. Chấm công và xử lý ngoại lệ | HLV vào/ra trên điện thoại. Quản lý duyệt công, chấm hộ và sửa công có dấu vết. | P0/P1, sau đợt 1 | 7–10 ngày |
| 3. Chốt kỳ lương và đối soát | Dòng lương từng người, kỳ lương, phiếu lương, thanh toán và ghi sổ quỹ thống nhất | P0/P1, sau khi hợp đồng dữ liệu đợt 2 ổn định | 8–12 ngày |
| 4. Pilot và vận hành | Báo cáo, cảnh báo, diễn tập khôi phục, pilot qua một kỳ lương, mở rộng theo workspace | P1, sau khi luồng 0–3 đạt nghiệm thu | 4–6 ngày kỹ thuật và một kỳ lương pilot |

Tổng ước tính **29–43 ngày công kỹ thuật và một kỳ lương pilot**. Giả định một lập trình viên quen với repo, có người vận hành xác nhận nghiệp vụ và có môi trường kiểm thử riêng. Thời gian chờ duyệt và xử lý bất nhất dữ liệu lịch sử sẽ được ước tính lại sau đợt 0.

## Thiết kế đích

| Đơn vị nghiệp vụ | Nguồn dữ liệu đề xuất | Quy tắc chính |
| --- | --- | --- |
| Ca dạy | `schedules` cho mẫu lịch và `class_sessions` cho ca cụ thể | Lịch định kỳ xác định theo `organization_id + schedule_id + ngày nghiệp vụ`. Ca phát sinh có ID riêng. Giữ snapshot địa điểm, lớp, giờ và múi giờ khi tạo ca. |
| Phân công | `schedule_coaches` cho mẫu, `session_coaches` cho ca cụ thể | Một dòng cho mỗi HLV-ca, có vai trò chính/trợ giảng, dấu vết thay thế và người đang có hiệu lực. Trên ca đã tạo, roster của ca là nguồn phân công. |
| Công HLV | Mở rộng `session_coaches` cho dữ liệu công và bổ sung bảng sự kiện công | Mốc vào/ra theo máy chủ, nguồn thao tác, trạng thái duyệt và lý do ngoại lệ lưu theo HLV. Mọi sửa công giữ bản ghi trước và sau. |
| Lương | Dòng lương theo kỳ tham chiếu phân công HLV-ca hoặc khoản điều chỉnh | Snapshot chứa vai trò, thời lượng đủ điều kiện, đầu vào tính lương, phiên bản quy tắc và số tiền. Lương tháng, phụ cấp và điều chỉnh có dòng riêng. |
| Thanh toán | `payroll_payments`, mapping mới theo dòng lương và `finance_transactions` | Một dòng lương được ghi nhận thanh toán tối đa một lần trong phạm vi bản phát hành đầu. Thanh toán, mapping, sổ quỹ và audit ghi cùng giao dịch. |

Trạng thái ca phục vụ quản lý lớp, gồm đã lên lịch, đã diễn ra và đã hủy. Trạng thái công thuộc từng HLV, gồm chờ vào, đã vào, đã ra hoặc ngoại lệ, chờ duyệt và đã kết luận. Dòng công đã kết luận ghi kết quả có công, vắng, có phép hoặc bị từ chối. Trạng thái kỳ lương và thanh toán được quản lý riêng. Đi muộn, về sớm và thiếu giờ ra là thông tin ngoại lệ, có thể tồn tại đồng thời.

```mermaid
flowchart LR
    S["Lịch và phân công"] --> C["Ca dạy theo ngày"]
    C --> A["Công riêng từng HLV"]
    A --> R["Quản lý duyệt công"]
    C --> T["Điểm danh học viên đã chốt"]
    T --> P["Dòng lương theo HLV"]
    R --> P
    P --> K["Chốt kỳ lương"]
    K --> F["Phiếu lương và sổ quỹ"]
```

### Chính sách nghiệp vụ cần chốt trong đợt 0

| Quyết định | Mặc định đề xuất cho pilot |
| --- | --- |
| Giờ nghiệp vụ | `Asia/Ho_Chi_Minh` cho workspace Việt Nam. Ca qua nửa đêm tính theo ngày bắt đầu. Lưu giờ thực tế có múi giờ và hiển thị theo workspace. |
| Cửa sổ chấm công | Mở check-in trước ca 30 phút, đánh dấu đi muộn sau 10 phút, ngừng check-in tự phục vụ khi ca kết thúc. Cho check-out sau khi đã vào và đến 60 phút sau ca. Ra trước giờ kết thúc tạo ngoại lệ để quản lý xem. |
| Thiếu giờ hoặc mất mạng | HLV gửi yêu cầu bổ sung có lý do. Khi gửi lại do mất kết nối, hệ thống trả về kết quả của thao tác trước nếu đã ghi. Thời lượng thiếu mốc qua duyệt ngoại lệ. |
| Dạy thay và đồng giảng | HLV chính và trợ giảng nhận công, lương theo vai trò riêng. Dạy thay trước khi bắt đầu chuyển phân công sang người dạy thực tế. Sau khi đã ghi công, quản lý xử lý ngoại lệ có lý do. |
| Duyệt và chi | Quản lý xác nhận công, người có quyền lương chốt kỳ, người có quyền thanh toán ghi nhận chi. Owner có thể kiêm nhiệm theo quy mô. Chấm hộ và sửa công phải ghi người thực hiện cùng lý do. |
| Tính lương | Giữ các quy tắc đang dùng sau khi đối chiếu. Chốt công thức theo ca, theo học viên, lương tháng, thưởng/phụ cấp, cách làm tròn và cách trả ca hủy hoặc có phép. Với `% doanh thu`, thống nhất phân bổ theo ca hoặc theo kỳ để tránh cộng cùng một doanh thu nhiều lần. |
| Kỳ đã chốt | Ghi điều chỉnh vào kỳ mở tiếp theo có tham chiếu khoản gốc. Pilot ghi nhận thanh toán ngoài hệ thống, một lần cho toàn bộ số tiền đến hạn của từng HLV trong kỳ. |

### Quyền theo vai trò

| Vai trò nghiệp vụ | Phạm vi thao tác |
| --- | --- |
| HLV | Xem lịch, công và lương của mình. Vào/ra ca được giao, đề nghị nghỉ hoặc sửa công và xem kết quả. Điểm danh học viên ở ca mình phụ trách. |
| Điều phối lịch | Tạo lịch, phân công, hủy ca, thêm ca bù và đổi người dạy trong phạm vi được cấp. |
| Người duyệt công | Xem và duyệt công trong phạm vi được cấp, xử lý ngoại lệ và chấm hộ có lý do. |
| Người quản lý lương | Xem dòng lương, sửa cấu hình, rà soát, chốt kỳ và lập điều chỉnh. |
| Người thanh toán | Xem phiếu đến hạn, ghi nhận chi và đối soát sổ quỹ. |

Triển khai qua hệ thống quyền hiện có, có tài khoản mẫu cho từng vai trò. Giới hạn theo điểm tập áp dụng xuyên suốt trang, truy vấn và thao tác ghi nếu workspace giao quyền theo điểm tập.

## Đợt 0 — Dựng môi trường và siết đường ghi

**Phạm vi mã** `database/rebuild/`, `database/README.md`, `package.json`, lockfile, `.gitignore`, `.github/workflows/`, `app/api/test-query/`, `utils/auth/`, các Server Action và RPC lịch/công/lương.

- [ ] Lập manifest migration có thứ tự tường minh, rà các cặp `022` và `026`, tách seed mẫu khỏi luồng triển khai. Tạo baseline đã kiểm thử cho DB mới và đường nâng cấp cho DB cũ. Giữ lịch sử migration đã áp dụng.
- [ ] Dựng staging tách dữ liệu với hai workspace, HLV chính, trợ giảng, HLV dạy thay, quản lý, người chốt lương và người thanh toán. Thêm một bộ dữ liệu cũ đã làm sạch, gồm ca đã duyệt/đã trả, lịch trùng và khoản lương cần đối soát.
- [ ] Thêm lệnh CI cho cài theo lockfile, lint, typecheck, build, test đơn vị và test DB. Version hóa mẫu cấu hình chỉ chứa placeholder. Gỡ route `api/test-query` khỏi bản phát hành.
- [ ] Chuẩn hóa quyền từ membership còn hiệu lực và workspace đang chọn. Tách xem bảng lương, duyệt công, quản lý kỳ và thanh toán. Áp cùng kiểm tra ở trang, Server Action và RPC. Rà policy, quyền đọc/ghi cột và quyền gọi function. Tách truy vấn công và khoản lương cá nhân khỏi dữ liệu chung của ca ngay cả trong giai đoạn tương thích.
- [ ] Trong luồng đang chạy, xác minh liên kết `organization_id`, lớp, lịch, ngày và ca trước ghi. Yêu cầu có phân công trực tiếp hoặc quyền chấm hộ hợp lệ. Chuyển dứt các caller liên quan sang RPC có kiểm tra quyền rồi thu hẹp quyền ghi trực tiếp, kể cả fallback ở client/server. Giữ lỗi kỹ thuật ở trạng thái có thể thử lại.
- [ ] Nâng Next.js lên nhánh còn hỗ trợ, đồng bộ bộ công cụ lint, nâng hoặc thay thư viện Excel dựa trên audit. Kiểm tra lại Next middleware, Supabase Auth, OAuth callback, đổi workspace và xuất/nhập Excel. [Hướng dẫn nâng Next.js](https://nextjs.org/docs/app/getting-started/upgrading) · [Hướng dẫn cài SheetJS](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)

**Nghiệm thu.** Dựng DB rỗng và nâng cấp dữ liệu đại diện đều qua CI. Người không có quyền hoặc thuộc workspace khác bị từ chối ở DB và API. HLV thông thường chỉ đọc công và lương của mình. Mọi cảnh báo phụ thuộc high/critical ảnh hưởng runtime đã được xử lý hoặc có quyết định chấp nhận rủi ro có thời hạn. Quyền chấm hộ và chi lương đã được người vận hành xác nhận.

## Đợt 1 — Định danh ca và phân công

**Phạm vi mã** `services/session.service.ts`, `utils/date.ts`, `app/(dashboard)/schedule/actions.ts`, `app/(dashboard)/dashboard/actions.ts`, `hooks/useTodaySessions.ts`, `hooks/useMySchedule.ts`, `hooks/useAttendance.ts` và migration mới.

- [ ] Viết hợp đồng dữ liệu chung cho lịch ngày, ca cụ thể và roster. Tách hai đường định danh ca định kỳ theo khóa lịch/ngày và ca phát sinh theo ID. Áp ngày bắt đầu/kết thúc hiệu lực của lịch và lưu thời điểm bắt đầu/kết thúc theo múi giờ nghiệp vụ.
- [ ] Tạo ca và snapshot phân công trong một giao dịch khi công bố ca, đổi ca hoặc có thao tác công đầu tiên. Ca đã tạo giữ nguyên lịch sử khi lịch mẫu bị sửa hoặc ngừng. Tất cả màn hình gọi cùng bộ phân giải ca và ngày nghiệp vụ.
- [ ] Chuyển tạo/sửa lịch và roster sang giao dịch. Kiểm tra ca chồng giờ của cùng HLV trong khoảng hiệu lực bằng ràng buộc hoặc khóa giao dịch. Cho hai ca nối tiếp nhau nếu giờ kết thúc ca trước trùng giờ bắt đầu ca sau.
- [ ] Làm luồng hủy ca, đổi giờ, thêm ca bù và đổi HLV theo từng ca, có lý do và audit. Đánh dấu phân công cũ đã được thay, giữ liên kết người thay và chuyển đúng quyền điểm danh học viên. Cảnh báo khi ca đã có công hoặc khóa dữ liệu.
- [ ] Tạo báo cáo backfill cho trùng lịch, ca không định danh được và roster không khớp. Đưa ca mơ hồ cho quản lý đối chiếu trước khi chuyển, đồng thời duy trì đường đọc lịch sử.

**Nghiệm thu.** Một lớp có ca sáng và tối độc lập khi xem, sửa, điểm danh và đọc lịch sử. Lịch hết hiệu lực biến mất khỏi danh sách ca mới. HLV dạy thay nhận đúng ca, người được thay nhìn thấy lịch sử và trạng thái phân công. Hai thao tác cập nhật lịch đồng thời giữ dữ liệu đầy đủ hoặc trả lỗi xung đột rõ ràng.

## Đợt 2 — Chấm công và xử lý ngoại lệ

**Phạm vi mã** `app/(dashboard)/my-checkin/`, `app/(dashboard)/my-attendance/`, `app/(dashboard)/dashboard/`, `app/(dashboard)/attendance/actions.ts`, `hooks/useMyAttendance.ts`, các truy vấn ca và RPC chấm công mới.

- [ ] Mở rộng bản ghi HLV-ca với giờ vào/ra, nguồn, phiên bản hàng và trạng thái duyệt. Tạo sự kiện check-in, check-out, khai bổ sung, duyệt và từ chối. Khóa duy nhất cho HLV-ca và mã yêu cầu cho thao tác gửi lại.
- [ ] Dùng thời gian máy chủ để áp cửa sổ thao tác. Vi phạm cửa sổ đưa vào luồng ngoại lệ. Gửi lại trả kết quả đã lưu, và check-out trước check-in bị từ chối. Cập nhật bản ghi công và sự kiện trong một giao dịch có khóa dòng hoặc kiểm tra phiên bản.
- [ ] Sửa màn hình di động để mỗi HLV thấy đúng ca, giờ vào/ra của mình, thời lượng và trạng thái yêu cầu sửa. Hiển thị gửi đang chờ, chưa xác nhận do lỗi mạng và kết quả sau tải lại. Lịch sử hỗ trợ lọc ngày, lớp và địa điểm.
- [ ] Tạo hàng đợi quản lý cho đi muộn, về sớm, vắng, có phép, thiếu giờ hoặc có yêu cầu sửa. Cho HLV xin nghỉ theo ca để điều phối sắp người thay. Cho duyệt theo từng HLV, duyệt theo lô có kết quả từng dòng, chấm hộ có lý do và trả về lý do từ chối. Điều kiện duyệt dựa trên quyền và phiên bản dữ liệu mới nhất.
- [ ] Giữ điểm danh học viên ở cấp ca. Lưu theo đúng người phụ trách, chốt danh sách cùng phiên bản đầu vào tính lương trước khi duyệt dòng lương phụ thuộc số học viên. Nếu thay đổi trước khi chốt kỳ, yêu cầu duyệt lại các dòng bị ảnh hưởng và giữ phiên bản cũ trong audit.

**Nghiệm thu.** Hai HLV cùng ca có hai bộ giờ và hai kết quả duyệt. Thử lại do mất mạng giữ nguyên mốc đã ghi. Sửa công tạo lịch sử trước/sau. Một HLV vắng hoặc thiếu giờ có thể được xử lý riêng trong khi quản lý vẫn duyệt công hợp lệ cho HLV còn lại.

## Đợt 3 — Chốt kỳ lương và đối soát

**Phạm vi mã** `services/salary-engine.service.ts`, `app/(dashboard)/payroll/`, `hooks/usePayroll.ts`, `app/(dashboard)/my-earnings/`, `services/excel/definitions/payroll.def.ts` và migration bảng dòng lương, mapping thanh toán.

- [ ] Chuyển đầu vào salary engine sang công đã duyệt và vai trò snapshot của từng HLV-ca. Dùng dữ liệu điểm danh hoặc doanh thu đã xác nhận khi quy tắc cần. Dữ liệu thiếu hoặc lỗi truy vấn phải hiển thị khoản cần đối soát. Công thức và cách làm tròn có bộ ví dụ vàng do vận hành ký xác nhận.
- [ ] Kết nối `payroll_periods` với dòng lương, khoản tháng, thưởng, phụ cấp và khấu trừ. Quản lý trạng thái kỳ nháp, chốt và hoàn tất thanh toán. Tách dòng tính theo ca và dòng tính theo tháng. Việc chốt khóa phiên bản dòng, lưu actor và kết quả tính.
- [ ] Chuyển màn hình quản lý, thu nhập cá nhân, phiếu lương và Excel sang cùng truy vấn dòng lương theo kỳ. Hiển thị đã duyệt, đến hạn, đã chi và điều chỉnh theo từng HLV. Tải lịch sử theo kỳ, có phân trang và lọc theo HLV, lớp, điểm tập.
- [ ] Dùng lại mô hình RPC thanh toán có khóa dòng ở migration `028`. Tính tổng từ các dòng đã chốt ở DB, kiểm tra toàn bộ dòng thuộc đúng HLV, kỳ và workspace, rồi ghi payment, mapping, chi sổ quỹ và audit cùng giao dịch. Dùng mã yêu cầu chống chi trùng. Khoản 0 đồng được kết luận theo nghiệp vụ và không phát sinh giao dịch chi dương.
- [ ] Xây báo cáo lệch giữa dòng lương, khoản thanh toán, sổ quỹ và Excel. Cho lập điều chỉnh có lý do sau khi đã chốt. Rà quyền đọc snapshot và số tiền ở API của HLV, dashboard quản lý, báo cáo và xuất dữ liệu.

**Nghiệm thu.** Sửa quy tắc sau chốt giữ nguyên phiếu đã chốt. Mỗi người có phiếu lương của riêng mình dù đồng giảng. Hai yêu cầu chi cùng một phiếu cho ra một lần ghi nhận. Tổng dòng đã chi bằng payment và bút toán sổ quỹ, đối soát chênh lệch bằng **0 đồng**.

## Đợt 4 — Pilot, báo cáo và vận hành

**Phạm vi mã** dashboard, bảng công, Excel, runbook migration/khôi phục, test tự động và cấu hình triển khai.

- [ ] Cung cấp bảng công theo kỳ, HLV, điểm tập và trạng thái, gồm ca được giao, giờ thực tế, ca vắng, đi muộn, yêu cầu sửa và hồ sơ duyệt. Thống nhất số liệu dashboard với báo cáo và phân quyền xuất.
- [ ] Ghi mã thao tác, thời gian và lỗi có cấu trúc ở các bước ghi công, duyệt và chi. Theo dõi lỗi kỹ thuật tách khỏi từ chối nghiệp vụ, quan sát truy vấn chậm, và giới hạn dữ liệu cá nhân trong log. Đo trên dữ liệu đại diện và đặt mục tiêu pilot cho p95 phản hồi ghi công dưới 2 giây trên kết nối ổn định. Thêm chỉ mục dựa trên truy vấn lọc thật.
- [ ] Cho một workspace dùng mô hình mới dưới cờ tính năng, gồm ít nhất một điểm tập có ca đồng giảng. Chạy một kỳ lương đối chiếu với bảng công được quản lý xác nhận. Dùng dữ liệu song song để đối soát, chỉ một đường được quyền ghi thanh toán thật.
- [ ] Diễn tập sao lưu và phục hồi trên môi trường riêng, cùng quy trình xử lý khi thiếu công hoặc phát hiện lệch chi. Chỉ định người vận hành có quyền dừng rollout và người duyệt đối soát.
- [ ] Sau nghiệm thu, mở dần theo workspace và theo dõi ngoại lệ qua kỳ đầu. Chốt thêm QR, GPS, offline, thông báo hoặc kết nối ngân hàng theo số liệu pilot.

**Nghiệm thu.** Pilot trải qua một kỳ đầy đủ, các ca mẫu khớp bảng quản lý, công và lương cá nhân không có sai lệch chưa xử lý. Không còn lỗi P0, lỗi chi trùng hoặc sự cố lộ dữ liệu. Backup được phục hồi thử và quy trình hỗ trợ có chủ sở hữu.

## Chuyển dữ liệu và mở tính năng

1. **Kiểm kê.** Sao lưu và chạy dry-run trên bản sao có dữ liệu được phép dùng. Đếm ca theo tổ chức, trạng thái, lịch và ngày. Ghi tổng đã trả theo tháng, HLV, payment và sổ quỹ. Liệt kê bản ghi không có lịch, nhiều ca cùng lớp/ngày, thiếu roster và mốc giờ chung.
2. **Bổ sung cấu trúc.** Thêm bảng, cột và khóa mới qua migration tăng dần. Lưu nguồn dữ liệu và trạng thái đối soát. Ràng buộc mới chỉ áp sau khi các bản ghi bất nhất được phân loại và xử lý phù hợp.
3. **Backfill.** Ưu tiên quan hệ từ payment và snapshot gốc khi ánh xạ lịch sử lương. Khoản đã trả giữ đúng HLV nhận, số tiền, ngày, payment và bút toán gốc. Mốc vào/ra không rõ người giữ giá trị thiếu, gắn trường nguồn lịch sử. Lỗi mapping vào hàng đợi xử lý. Chạy lại batch giữ nguyên kết quả và số lượng bản ghi.
4. **Đọc đối chiếu.** So sánh kết quả hai mô hình trên staging theo ca định danh, HLV, kỳ và tổng lương. Kiểm tra bản ghi được tạo sau lần dry-run cuối bằng mốc cutover rõ ràng. Ký xác nhận mọi lệch có lý do hoặc sửa trước khi mở pilot.
5. **Chuyển quyền ghi.** Bật theo workspace ở đầu kỳ mở. Mỗi workspace chỉ có một đường ghi công và thanh toán có thẩm quyền. Khi gặp lệch dữ liệu, dừng chi và tạm dừng mở rộng, giữ mọi sự kiện phát sinh để đối soát. Chỉ chuyển về luồng cũ ở workspace chưa có giao dịch thật theo mô hình mới. Với workspace đã chi, hoàn tất đối soát trước khi quyết định sửa tiến hoặc phục hồi theo runbook.

## Ma trận kiểm thử bắt buộc

| Kịch bản | Kết quả cần đạt | Lớp kiểm thử |
| --- | --- | --- |
| Một lớp có hai ca cùng ngày, lịch hết hiệu lực và ca phát sinh | Mỗi thao tác đi đúng ca, lịch hết hạn không tạo ca mới | DB + E2E |
| Trùng giờ khi hai quản lý lưu lịch cùng lúc, ca nối tiếp | Chặn cặp chồng giờ, lưu được cặp nối tiếp | DB, hai phiên đồng thời |
| Hai HLV check-in/check-out cùng ca, một người gửi lại sau mất mạng | Hai dòng công độc lập, giờ giữ nguyên, audit một lần cho mỗi thao tác hợp lệ | DB + E2E mobile |
| Múi giờ thiết bị khác workspace, sát nửa đêm và cuối tháng | Ngày công theo workspace, ca qua đêm vào đúng kỳ, thời lượng chính xác | Đơn vị + DB |
| Dạy thay, hủy, đi muộn, ra sớm, vắng, có phép, quên giờ ra | Quyền theo phân công mới, ngoại lệ và lương theo quy tắc đã chốt | DB + E2E |
| HLV đọc công/lương HLV khác, HLV ngoài workspace, thành viên đã vô hiệu | Từ chối ở truy vấn và thao tác ghi, kể cả khi truy cập thẳng qua API | DB + tích hợp |
| Quản lý duyệt khi điểm danh học viên đang được sửa | Lương dùng đúng phiên bản đầu vào, xung đột trả lỗi hoặc yêu cầu tính lại | DB, hai phiên đồng thời |
| Ca đồng giảng HLV chính 200.000đ và trợ giảng 120.000đ, cộng phụ cấp 50.000đ của HLV chính | Hai phiếu 250.000đ và 120.000đ, tổng chi 370.000đ. Thay rule sau chốt giữ nguyên số đã chốt. | Đơn vị + E2E + đối soát |
| Chi lại do mất kết nối, hai yêu cầu đồng thời, lỗi ghi sổ giữa chừng | Một lần chi và một bút toán cho cùng khoản. Lỗi giữa chừng rollback cả giao dịch. | DB, hai phiên đồng thời |
| Dựng mới, nâng cấp lặp lại và khôi phục dữ liệu lịch sử | Mọi ca đã trả giữ đúng tiền và liên kết, không tự sinh giờ thiếu, không trùng payment | DB + diễn tập phục hồi |

Dữ liệu tổng hợp và tài khoản test dùng trong CI. Bổ sung kiểm thử trình duyệt cho luồng tạo lịch → check-in/out → duyệt → chốt → chi → xem phiếu, cùng kiểm thử hồi quy điểm danh học viên, học phí và sổ quỹ.
