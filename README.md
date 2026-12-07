# BlueMoon

Ứng dụng quản lý chung cư dựa trên `Bao_cao.docx`. Frontend dùng HTML, CSS và JavaScript. Backend chạy trên Node.js và lưu dữ liệu trong SQLite. Cần **Node.js 24 trở lên**. Ứng dụng sử dụng các mô-đun có sẵn của Node.js nên có thể chạy ngay khi có Node.js.

## Chạy bản demo

Trong PowerShell, tại thư mục dự án, chạy:

```powershell
npm run demo
```

Mở [http://127.0.0.1:8080](http://127.0.0.1:8080). Có thể bấm nút tài khoản dùng thử trên màn hình đăng nhập.

| Vai trò | Tài khoản | Mật khẩu demo |
| --- | --- | --- |
| Quản trị viên | `admin` | `admin123` |
| Kế toán | `accountant` | `accountant123` |
| Cư dân | `resident1` | `user123` |

Dữ liệu demo được tạo trong `data/demo.sqlite` ở lần chạy đầu và được lưu qua các phiên. Chế độ ngoại tuyến hiển thị bảng tổng quan minh họa ở dạng chỉ đọc sau khi trình duyệt đã tải ứng dụng lần đầu.

## Chạy với cơ sở dữ liệu riêng

```powershell
$env:BLUEMOON_ADMIN_PASSWORD = Read-Host "Mat khau khoi tao" -MaskInput
npm start
```

Lần đầu ứng dụng tạo `data/bluemoon.sqlite` và tài khoản `admin` với mật khẩu đã đặt. Đây là mật khẩu khởi tạo và cần tối thiểu 8 ký tự. Các lần chạy sau dùng tài khoản đã lưu.

Nếu dùng Docker, đặt biến môi trường trên rồi chạy `docker compose up --build`. Compose tạo volume `bluemoon-data` để giữ dữ liệu và công bố cổng 8080 trên loopback. Cấu hình có sẵn:

| Biến môi trường | Mặc định / mục đích |
| --- | --- |
| `PORT` | `8080` ngoài Docker |
| `HOST` | `127.0.0.1` ngoài Docker |
| `BLUEMOON_DB` | Đường dẫn SQLite, tương đối theo thư mục chạy hoặc tuyệt đối |
| `BLUEMOON_ORIGIN` | Origin của ứng dụng nếu chạy sau reverse proxy |
| `BLUEMOON_SECURE_COOKIE` | Đặt `1` khi ứng dụng được phục vụ qua HTTPS |

## Đối chiếu báo cáo

| Phạm vi | Tính năng |
| --- | --- |
| UC01–03 | Đăng nhập, đăng xuất, dashboard, đăng ký cư dân, duyệt và quản lý tài khoản, khóa và đổi vai trò |
| UC04–07 | Hộ gia đình, cư dân, gắn/gỡ/chuyển thành viên, tìm kiếm không dấu, lọc, phân trang và nhật ký |
| UC08–10 | Danh mục phí, tính theo sáu phương thức, tạo/đóng/mở đợt, tự gán phí, chuyển nợ và ghi lịch sử chỉ số |
| UC11–13 | Công nợ, thu một phần hoặc toàn phần, tra cứu và in biên lai, giới hạn dữ liệu cư dân theo căn hộ |
| UC14–15 | Thống kê theo tháng, đợt và loại phí, xuất Excel cư dân, biên lai theo đợt/ngày và công nợ theo đợt |
| Mục 4.3 và 4.5 | Phương tiện, hồ sơ cá nhân, đổi mật khẩu và thông báo trong ứng dụng |

Khi tạo đợt, đơn giá và số lượng dùng để tính phí được lưu theo từng khoản đã gán. Phí điện nước chờ chỉ số. Khoản bắt buộc còn dư được chuyển sang kỳ mới một lần và biên lai cũ vẫn tra cứu được. Phí tự nguyện nằm ngoài số công nợ bắt buộc. Hệ thống ghi nhận tiền mặt hoặc chuyển khoản đã nhận và khóa thao tác thu/cập nhật chỉ số khi đợt đóng. Số tiền lưu theo đồng Việt Nam nguyên và giao dịch vượt số tiền còn lại bị từ chối.

Phân quyền theo ma trận tại mục 2.1.3. Quản trị viên tạo danh mục và đợt thu. Kế toán quản lý phương tiện và chỉ số, ghi nhận tiền nộp, tra cứu biên lai và xuất báo cáo. Tài khoản cư dân được quản trị viên liên kết với căn hộ qua màn hình Tài khoản. Mật khẩu băm bằng scrypt có salt và phiên dùng cookie HttpOnly.

## Mã nguồn và kiểm thử

- `public/` chứa giao diện, biểu đồ, biểu mẫu và chế độ xem thử ngoại tuyến.
- `server/` chứa HTTP API, xử lý nghiệp vụ, lược đồ SQLite, bộ tạo Excel và dữ liệu demo.
- `test/` kiểm tra handler HTTP với một cơ sở dữ liệu riêng trong bộ nhớ, bao gồm quyền truy cập, tính phí, giao dịch thanh toán đồng thời, chuyển nợ và xuất Excel.

```powershell
npm test
```
