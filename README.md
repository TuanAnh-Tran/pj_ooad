# S-Ride — Hệ thống đặt xe công nghệ

**Học phần** Phân tích và Thiết kế Hướng đối tượng (OOAD), Đại học Bách khoa Hà Nội.

S-Ride minh họa luồng đặt xe của hành khách tại Hà Nội, từ báo giá đến theo dõi, hủy và đánh giá chuyến. Hệ thống gồm giao diện web JavaScript và Leaflet, API Flask và cơ sở dữ liệu SQLite.

## Chạy ứng dụng

1. Cài Python 3.10+ và chạy `python -m pip install flask` nếu máy chưa có Flask.
2. Nhấp đúp `run_app.bat` trên Windows hoặc chạy `python app.py` trong thư mục dự án.
3. Mở [S-Ride trên localhost](http://127.0.0.1:5000). Nếu trình duyệt mở trước khi Flask sẵn sàng, tải lại trang.

Mục **Tài khoản → Đăng nhập** hiển thị tài khoản demo `sride_demo` và mật khẩu `sride2026`, kèm nút sao chép. Cũng có thể tạo tài khoản riêng. Phiên đăng nhập được lưu trong trình duyệt tối đa 7 ngày và kết thúc khi đăng xuất.

## Luồng hành khách

1. Chọn điểm đón và điểm đến bằng ô tìm kiếm, gợi ý nhanh hoặc ghim trên bản đồ.
2. Bấm **Tìm chuyến xe ngay** để xem tuyến, thời gian dự kiến và giá của S-Bike, S-Car 4 chỗ, S-Car 7 chỗ và S-Eco. Mở **Mã ưu đãi** để chọn mã phù hợp với loại xe và mức cước.
3. Đăng nhập rồi bấm **Xác nhận đặt xe**. Mỗi tài khoản có tối đa một chuyến đang hoạt động. Khách khác vẫn có thể đặt xe bằng tài khoản của mình.
4. Theo dõi tài xế đến đón và xe chạy tới điểm đến. Có thể hủy khi đang tìm xe hoặc khi tài xế đang đến đón. Có thể tải lại trang để khôi phục chuyến đang hoạt động.
5. Xem cước gốc, mức giảm và tổng cước khi chuyến hoàn thành. Gửi đánh giá hoặc mở **Lịch sử chuyến đi** để xem các chuyến của tài khoản đang đăng nhập.

### Báo giá và voucher

Flask lấy tuyến từ OSRM và dùng tuyến thẳng cùng cự ly ước tính khi dịch vụ định tuyến không phản hồi. Server tính bảng giá, lưu điểm đón, điểm đến, tuyến và giá từng loại xe dưới một mã báo giá có hiệu lực **10 phút**. Khi đặt, trình duyệt gửi mã báo giá, loại xe, mã voucher và phương thức thanh toán. Server lấy lại giá đã báo, kiểm tra voucher và ghi chuyến. Mã báo giá được dùng một lần khi tạo chuyến thành công. Báo giá tạo lúc chưa đăng nhập vẫn dùng được sau khi đăng nhập.

`SRIDE20K` giảm 20.000đ từ mức cước 40.000đ. `XANH247` giảm 20% cho S-Eco từ 30.000đ, tối đa 30.000đ. `BACHKHOA50` và `CHAOBAN` là mã mẫu kiểm tra theo ngưỡng cước và mức giảm. Bản demo dùng chung bộ mã này cho các tài khoản.

### Phạm vi mô phỏng

- **Tài xế và vị trí xe.** Backend chọn ngẫu nhiên một tài xế mẫu đúng loại xe. Màn hình tìm xe chạy khoảng 10 giây. Vị trí xe và các trạng thái tiếp theo được tính theo thời gian mô phỏng. Tin nhắn tài xế lấy từ các câu trả lời mẫu và màn hình gọi điện mô phỏng cuộc gọi.
- **Giao thông.** Mật độ, vận tốc và tình trạng ùn tắc được sinh từ dữ liệu đường mẫu. Nhãn trên màn hình báo giá mô tả tình trạng chung của khu vực.
- **Thanh toán và an toàn.** Tiền mặt, MoMo và ZaloPay là các lựa chọn minh họa. Cửa sổ an toàn sao chép mã chuyến, điểm đón và điểm đến. Nút SOS hiển thị thông báo mô phỏng tại chỗ.
- **Dữ liệu cũ.** Các chuyến demo được tạo trước khi có tài khoản vẫn nằm trong SQLite và chưa được gán cho hành khách nào.

## Sơ đồ OOAD

### Trạng thái chuyến đi

```mermaid
stateDiagram-v2
    state "Đang tìm xe" as Matching
    state "Tài xế đang đến đón" as Arriving
    state "Tài xế đã đến" as Arrived
    state "Đang đi tới điểm đến" as Ongoing
    state "Hoàn thành" as Completed
    state "Đã hủy" as Cancelled

    [*] --> Matching: Xác nhận đặt xe thành công
    Matching --> Arriving: Hết thời gian tìm xe
    Arriving --> Arrived: Xe đến điểm đón
    Arrived --> Ongoing: Bắt đầu chặng đi
    Ongoing --> Completed: Xe đến điểm đến
    Matching --> Cancelled: Khách hủy
    Arriving --> Cancelled: Khách hủy
    Completed --> [*]
    Cancelled --> [*]
```

Server lưu mốc khởi hành và thời lượng từng chặng trong `trip_simulations`. Khi giao diện hỏi trạng thái, server tính trạng thái hiện tại từ thời gian đã trôi qua. Đánh giá được lưu trên chuyến sau khi giao diện hiển thị trạng thái hoàn thành.

### Trình tự đặt xe

```mermaid
sequenceDiagram
    actor Khach as Hành khách
    participant Web as Giao diện S-Ride
    participant API as Flask API
    participant Route as OSRM
    participant DB as SQLite

    Khach->>Web: Chọn điểm đón và điểm đến
    Web->>API: POST /api/estimate-fare
    API->>Route: Yêu cầu tuyến đường
    Route-->>API: Tuyến và cự ly
    API->>DB: Lưu mã báo giá và bảng giá
    API-->>Web: Mã báo giá, tuyến và giá theo từng loại xe
    Khach->>Web: Chọn xe, voucher và xác nhận
    opt Khách chưa đăng nhập
        Web->>API: Đăng ký hoặc đăng nhập
        API-->>Web: Phiên hành khách
        Khach->>Web: Xác nhận lại chuyến
    end
    Web->>API: POST /api/book-ride với mã báo giá
    API->>DB: Đọc báo giá, kiểm tra chuyến đang chạy và voucher
    alt Yêu cầu hợp lệ
        API->>Route: Tìm tuyến từ tài xế tới điểm đón
        API->>DB: Kiểm tra lại và tạo chuyến trong một giao dịch
        API-->>Web: Mã chuyến và trạng thái tìm xe
        loop Trong khi chuyến hoạt động
            Web->>API: GET /api/trip/{id}/status
            API-->>Web: Trạng thái, vị trí mô phỏng và thời gian còn lại
        end
    else Yêu cầu bị từ chối
        API-->>Web: Thông báo và thông tin khôi phục hoặc lấy báo giá mới
    end
```

## Ca kiểm thử

Chạy `python -m unittest discover -s tests -v` từ thư mục dự án. Bộ test dùng một SQLite tạm cho mỗi ca và tuyến OSRM mẫu để kiểm tra kết quả ổn định.

| Ca tự động | Kết quả mong đợi |
| --- | --- |
| Khách chưa đăng nhập đặt xe rồi đăng nhập | Server chặn yêu cầu đầu và chấp nhận cùng báo giá sau khi đăng nhập. |
| Đặt xe với dữ liệu cước hoặc tọa độ thừa | Chuyến và lịch sử dùng tuyến, cự ly và giá từ báo giá đã lưu. |
| Dùng báo giá hết hạn, đã dùng hoặc thuộc tài khoản khác | Server yêu cầu lấy báo giá mới. |
| Dùng `XANH247` sai loại xe | S-Bike bị từ chối. S-Eco đủ điều kiện nhận mức giảm đúng. |
| Hai hành khách sử dụng hệ thống | Mỗi khách có thể đặt xe và chỉ xem, theo dõi hoặc hủy chuyến của mình. |
| Hai yêu cầu đồng thời cho cùng một tài khoản | Chỉ một yêu cầu tạo được chuyến. |
| Khôi phục chuyến, đổi trạng thái và tới đích | Trạng thái theo đúng thứ tự, yêu cầu hủy sau khi tài xế đến bị từ chối và khách có thể đánh giá, đặt lại sau khi hoàn thành. |

### Kịch bản demo trên web

1. Mở trang khi chưa đăng nhập, chọn tuyến **Đại học Bách khoa → Hồ Gươm**, xem giá rồi bấm **Đăng nhập để đặt xe**.
2. Dùng tài khoản demo, chọn xe và áp một mã đang xuất hiện. Ghi lại tổng cước rồi xác nhận đặt. Tải lại trang khi xe đang chạy và đối chiếu mã chuyến. Khi hoàn thành, kiểm tra tổng cước trên hóa đơn và gửi đánh giá.
3. Mở một hồ sơ trình duyệt khác, tạo tài khoản thứ hai. Trong lúc một chuyến của tài khoản đầu đang chạy, đặt một chuyến ở tài khoản thứ hai. Bấm **Hủy tìm xe** ngay sau khi đặt và xem trạng thái **Đã hủy** trong lịch sử của tài khoản thứ hai.

## Cấu trúc dự án

| Tệp hoặc thư mục | Vai trò |
| --- | --- |
| `run_app.bat`, `app.py` | Khởi động trên Windows, tạo ứng dụng Flask và đăng ký các nhóm API. |
| `database.py`, `sride.db` | Định nghĩa bảng, nâng cấp SQLite và khởi tạo dữ liệu mẫu. |
| `sride/accounts.py` | Đăng ký, đăng nhập, đăng xuất và xác thực phiên hành khách. |
| `sride/fares.py`, `sride/trips.py`, `sride/trip_state.py` | Báo giá, voucher, giao dịch đặt xe và trạng thái mô phỏng. |
| `sride/maps.py`, `sride/geocoding.py`, `sride/demo_data.py` | Tuyến đường, giao thông, tra cứu địa chỉ và dữ liệu mẫu. |
| `templates/index.html`, `static/js/` | Trang chính và các module cho tài khoản, địa điểm, bản đồ, báo giá, chuyến đi và lịch sử. `app.js` khởi tạo các module. |
| `static/css/`, `static/data/` | CSS theo nhóm giao diện và dữ liệu đường dành cho lớp giao thông mô phỏng. |
| `tests/test_booking.py` | Kiểm thử hồi quy luồng đặt xe. |
