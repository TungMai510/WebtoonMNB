# Webtoon Studio

Website đọc truyện và Studio quản trị bằng React, TypeScript, Express và Vite. Người đọc xem truyện đã xuất bản; quản trị viên đăng nhập để quản lý bộ truyện, chương, ảnh bìa và trang truyện.

## Chạy Studio trên máy

1. Cài Node.js phiên bản 22.9 trở lên.
2. Mở thư mục dự án trong VS Code.
3. Tạo tệp cấu hình cục bộ và đặt mật khẩu quản trị riêng:

   ```powershell
   Copy-Item .env.example .env
   ```

   Mở `.env`, đặt `ADMIN_EMAIL`, một `ADMIN_PASSWORD` mạnh và `SESSION_SECRET` ngẫu nhiên dài ít nhất 32 ký tự. Không đưa `.env` lên GitHub.

4. Mở Terminal trong VS Code và chạy:

   ```powershell
   npm install
   npm run dev
   ```

5. Mở địa chỉ hiện trong Terminal (thường là `http://localhost:5173/WebtoonMNB/`), rồi chọn **Studio** để đăng nhập. API chạy nội bộ ở cổng 3000.
6. Nhấn **Ctrl+C** trong Terminal để dừng ứng dụng.

Khi chạy cục bộ, dữ liệu truyện được lưu trong `.data/studio.sqlite`; ảnh tải lên nằm trong `.data/uploads/`. Hai thư mục này không được Git theo dõi.

## Tính năng Studio

- Tạo, sửa, xuất bản hoặc xóa nhiều bộ truyện.
- Cập nhật phần giới thiệu và ảnh bìa.
- Thêm, sửa và xóa từng chương.
- Tải nhiều trang ảnh cùng lúc; ảnh được xếp theo tên tệp (ví dụ `trang1.png`, `trang2.png`).
- Đổi thứ tự hoặc xóa từng ảnh.
- Trình đọc truyện công khai, cuộn dọc theo các trang.

Chỉ tài khoản quản trị cấu hình trên máy chủ mới có quyền chỉnh sửa. Không có chức năng tự đăng ký tài khoản. Tệp bìa và chương 1 ban đầu được nạp vào dữ liệu cục bộ ở lần chạy đầu.

## Azure Storage

Để lưu dữ liệu và ảnh trên Azure, cấu hình ứng dụng bằng `AZURE_STORAGE_ACCOUNT_URL`, ví dụ `https://tenstorage.blob.core.windows.net`. Ứng dụng dùng Managed Identity trên Azure hoặc `DefaultAzureCredential` ở môi trường phát triển; identity cần quyền **Storage Blob Data Contributor** và **Storage Table Data Contributor**. Tài khoản Storage phải cho phép tạo container đọc công khai `comic-media` để người đọc tải ảnh; API và các bảng dữ liệu vẫn chỉ truy cập từ máy chủ.

Ở môi trường Azure, đặt thêm `NODE_ENV=production`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, và `DATA_DIRECTORY=/home/data`. Cấu hình Node.js 22.9+ và build frontend với đường dẫn gốc:

```powershell
$env:VITE_BASE_PATH = '/'
npm ci
npm run build
npm start
```

Tạo Storage Account và phân quyền Managed Identity trước khi khởi động ứng dụng. Backend hiện đã hỗ trợ Azure Blob Storage và Azure Tables; chưa có Azure resources hoặc credentials được tạo trong repository này.

## GitHub Pages

Workflow `.github/workflows/deploy-pages.yml` vẫn xuất bản frontend tĩnh ở <https://tungmai510.github.io/WebtoonMNB/>. Trang tĩnh giữ chế độ đọc nội dung mẫu nhưng không chạy backend hay đăng nhập Studio. Để dùng Studio công khai, cần triển khai Node server lên Azure App Service và mở ứng dụng từ cùng domain của máy chủ để đăng nhập an toàn.

## Kiểm tra

```powershell
npm test
npm run build
```
