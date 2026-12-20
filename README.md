# XăngDựBáo.vn — Website Dự báo Giá Xăng Dầu Việt Nam

Ứng dụng web full-stack (Node.js 22 + Express + SQLite + Leaflet OpenStreetMap) cho bài toán dự báo giá xăng dầu Việt Nam theo mô hình Freemium (Free / Pro).

## Tính năng chính
- **Bắt buộc đăng nhập:** Xác thực bằng email/mật khẩu (`scrypt` + HTTP-only session cookie). Có sẵn 2 tài khoản mẫu:
  - Gói Free: `free@xangdubao.vn` / `123456`
  - Gói Pro: `pro@xangdubao.vn` / `123456`
- **Phân quyền Free vs. Pro:**
  - **Free:** Xem giá Vùng 1/Vùng 2, dự báo biên độ cơ bản (`±230 đ/lít`), so sánh Petrolimex/PVOIL/Saigon Petro/Mipec, bản đồ cây xăng GPS, tin tức & lịch sử 1 năm.
  - **Pro:** Mở khóa dự báo độ chính xác cao (`±55 đ/lít` kèm điểm ước tính & phân rã yếu tố MOPS/USD-VND/Quỹ BOG), xem biểu đồ 3 năm & 10 năm, và **tải dữ liệu lịch sử 10 năm (2016–2026)** dạng **CSV (Excel)** & **JSON**.
- **Cập nhật thị trường tự động hàng giờ:** Tự động kéo giá dầu Brent (`BZ=F`), WTI (`CL=F`), xăng RBOB (`RB=F`) và tỷ giá `USD/VND` mỗi 60 phút (có nút cập nhật thủ công và cơ chế fallback an toàn).
- **Bản đồ cây xăng thực tế:** Tích hợp **Leaflet + OpenStreetMap + Overpass API** hỗ trợ định vị GPS trình duyệt, tìm cây xăng thật theo bán kính và mở chỉ đường Google Maps.

## Chạy cục bộ
```bash
npm install
npm start
```
Mở `http://localhost:3000`.
