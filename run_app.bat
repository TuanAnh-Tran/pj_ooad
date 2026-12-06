@echo off
chcp 65001 >nul
title S-RIDE - Smart Ride-Hailing Platform
color 0A

echo =====================================================================
echo                S-RIDE - ĐẶT XE CÔNG NGHỆ THÔNG MINH
echo          HỌC PHẦN: PHÂN TÍCH VÀ THIẾT KẾ HƯỚNG ĐỐI TƯỢNG (OOAD)
echo                    ĐẠI HỌC BÁCH KHOA HÀ NỘI
echo =====================================================================
echo.
echo [1/3] Đang kiểm tra môi trường Python...
python --version
if errorlevel 1 (
    echo [LỖI] Không tìm thấy Python! Vui lòng cài đặt Python 3.10+ trước khi chạy.
    pause
    exit /b
)

echo.
echo [2/3] Đang khởi tạo cơ sở dữ liệu SQLite...
python database.py

echo.
echo [3/3] Đang khởi động máy chủ S-Ride Web App...
echo App sẽ tự động mở trình duyệt tại: http://127.0.0.1:5000
echo Nhấn Ctrl+C để dừng máy chủ bất cứ lúc nào.
echo.

start "" "http://127.0.0.1:5000"
python app.py

pause
