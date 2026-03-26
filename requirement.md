# LLM Autocompletion - VS Code Extension

**LLM Autocompletion** là một tiện ích mở rộng (extension) cho Visual Studio Code, mang đến trải nghiệm tự động hoàn thành mã nguồn (Inline Autocompletion) mạnh mẽ bằng cách sử dụng trực tiếp các mô hình ngôn ngữ lớn (LLM) thông qua API Chat.

Tiện ích này đặc biệt hữu ích khi bạn muốn tích hợp các mô hình tiên tiến từ **OpenAI (họ GPT)** hoặc **Anthropic (họ Claude)** vào quy trình lập trình của mình mà không cần phải phụ thuộc vào các dịch vụ bên thứ ba trung gian. Hệ thống sử dụng kỹ thuật Prompt Engineering chặt chẽ (Fill-In-The-Middle - FIM) để ép các mô hình Chat hoạt động như những công cụ gợi ý mã nguồn chuyên dụng.

---

## Tính năng nổi bật

* **Hỗ trợ đa mô hình:** Tương thích hoàn toàn với API `/v1/chat/completions` của OpenAI và `/v1/messages` của Anthropic.
* **Gợi ý thông minh (Ghost Text):** Hiển thị mã nguồn gợi ý trực tiếp ngay tại vị trí con trỏ dưới dạng chữ mờ (ghost text). Nhấn `Tab` để chấp nhận.
* **Tùy biến cao:** Cho phép người dùng tự do cấu hình API Key, tên model và giới hạn số lượng token phản hồi thông qua giao diện cài đặt của VS Code.
* **Xử lý nội dung tự động:** Tự động loại bỏ các định dạng Markdown thừa (như ```python) để đảm bảo mã nguồn được chèn vào một cách hoàn hảo, giữ nguyên thụt lề (indentation).

---

## Hướng dẫn Cài đặt

Vì extension này được đóng gói dưới dạng file `.vsix`, bạn có thể cài đặt thủ công vào VS Code theo các bước sau:

**Cách 1: Cài đặt qua giao diện VS Code**
1. Mở Visual Studio Code.
2. Điều hướng đến tab **Extensions** (Phím tắt: `Ctrl+Shift+X` trên Windows/Linux hoặc `Cmd+Shift+X` trên macOS).
3. Nhấp vào biểu tượng dấu ba chấm `...` (Views and More Actions) ở góc trên cùng bên phải của bảng Extensions.
4. Chọn **Install from VSIX...**
5. Tìm và chọn file `llm-autocompletion-1.0.0.vsix` mà bạn đã tải về hoặc vừa đóng gói.

**Cách 2: Cài đặt qua Command Line**
Mở terminal và chạy lệnh sau (thay đổi đường dẫn tới file `.vsix` của bạn):
```bash
code --install-extension path/to/llm-autocompletion-1.0.0.vsix