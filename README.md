# Luân Giới: Mặt Nạ Bạc

Website đọc webtoon bằng React, TypeScript và Vite. Trang giới thiệu sử dụng ảnh bìa có sẵn; mục Chương 1 tự tìm và sắp xếp các trang PNG theo số thứ tự.

## Chạy trên máy

1. Cài Node.js phiên bản 20 trở lên.
2. Mở thư mục dự án trong VS Code.
3. Mở Terminal trong VS Code và chạy:

   ```powershell
   npm install
   npm run dev
   ```

4. Mở địa chỉ hiện trong Terminal (thường là `http://localhost:5173`).
5. Nhấn **Ctrl+C** trong Terminal để dừng website.

## Kiểm tra bản dựng

```powershell
npm run build
npm run preview
```

Ảnh bìa và trang truyện được lưu trong thư mục dự án, nên giữ nguyên `Bìa Chính thức.png` và `Chương 1/` khi chạy hoặc triển khai website.

## Xuất bản lên GitHub Pages

Workflow trong `.github/workflows/deploy-pages.yml` tự build và xuất bản website mỗi khi có thay đổi trên nhánh `main`. Trong repository GitHub, vào **Settings → Pages**, chọn **GitHub Actions** làm nguồn triển khai. Sau khi workflow hoàn tất, website sẽ có tại:

<https://tungmai510.github.io/WebtoonMNB/>
