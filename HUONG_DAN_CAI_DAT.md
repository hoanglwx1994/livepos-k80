# Hướng dẫn cài đặt & sử dụng LivePOS K80 (Bản cài .exe tự động cập nhật)

## 1. Cài đặt trên máy tính PC Windows (1 file .exe duy nhất — không cần cài Node.js)
1. Tải file **`LivePOS-K80-Setup-x.x.x.exe`** từ mục **Releases** trên GitHub.
2. Nháy đúp file `.exe` → bấm **Next** → **Install** → **Finish**.
   - Nếu Windows hiện màn hình xanh *Windows protected your PC*, bấm **More info** → **Run anyway**.
   - Nếu Windows Firewall hỏi quyền mạng, tích **Private networks** → bấm **Allow access** (để điện thoại qua Wi-Fi kết nối được vào PC).
3. Phần mềm sẽ tạo biểu tượng **LivePOS K80** ngoài màn hình Desktop và chạy ngầm dưới khay hệ thống (góc dưới phải màn hình) kể cả khi bạn bấm dấu X đóng cửa sổ.
4. **Tự động cập nhật:** Mỗi khi có phiên bản mới, phần mềm tự tải ngầm và hiện thông báo bấm **Cập nhật ngay** — bạn **không bao giờ phải gỡ ra cài lại** và mọi dữ liệu/cài đặt đều được giữ nguyên trong `%APPDATA%\LivePOS K80`.

---

## 2. Mở WebApp trên điện thoại (dùng được cả iPhone iOS lẫn Android)
1. Đảm bảo điện thoại bắt Wi-Fi từ cùng cục modem/router cắm dây mạng của PC và máy in K80.
2. Trên màn hình phần mềm PC, bấm biểu tượng **📱 (QR)** ở góc trên phải → lấy Camera điện thoại quét mã QR.
3. **Lưu thành App trên màn hình chính:**
   - **Trên iPhone (Safari):** Bấm nút **Chia sẻ (mũi tên lên)** → **Thêm vào MH chính** → **Thêm**.
   - **Trên Android (Chrome):** Bấm nút **Cài ngay** hiện ở thanh xanh trên cùng (hoặc menu `⋮` → **Cài đặt ứng dụng**).

---

## 3. Đăng nhập Facebook để vào danh sách Fanpage, Bài live & Bài đăng (giống TPos)
1. **Cấu hình Meta App (chỉ làm 1 lần duy nhất):**
   - Vào https://developers.facebook.com → **My Apps** → **Create App** → chọn **Other** → **Business** → tạo app (ví dụ `LivePOS K80`).
   - Vào **App settings → Basic**, copy **App ID** và **App Secret**.
   - Vào **Add Product → Facebook Login for Business (hoặc Facebook Login)** → **Settings** → thêm vào ô *Valid OAuth Redirect URIs*:
     `http://localhost:3000/auth/facebook/callback`
     rồi bấm **Save Changes**.
   - Mở **LivePOS K80** trên PC → bấm **⚙️ Cài đặt** → dán **App ID** & **App Secret** → bấm **Lưu cài đặt**.
2. **Đăng nhập Facebook (1 bấm như TPos):**
   - Trên màn hình PC, bấm vào **Chọn kênh facebook** → bấm nút xanh **`f Đăng nhập facebook`** → chọn các Fanpage của bạn và bấm **Tiếp tục / Cho phép**.
   - Ngay lập tức toàn bộ Fanpage sẽ hiện ra trong mục **Kênh đã kết nối** trên cả PC lẫn điện thoại iPhone/Android!
   - Bấm vào tên Fanpage → chọn **Bài live** hoặc **Bài đăng** → bấm vào phiên đang Live để vào màn hình **Tạo đơn hàng**.

---

## 4. Kết nối máy in nhiệt K80
1. Cắm dây mạng máy in K80 vào chung router Wi-Fi với PC và bật nguồn máy in.
2. Trong app bấm **⚙️ Cài đặt** → bấm **🔍 Quét tìm IP máy in** → bấm chọn IP hiện ra → bấm **🖨️ In thử K80** → **💾 Lưu cài đặt**.
