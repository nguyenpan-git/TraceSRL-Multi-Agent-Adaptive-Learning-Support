# TraceSRL Multi-Agent Adaptive Learning Support

Hệ thống hỗ trợ học tập có AI gồm giao diện làm bài, chat với gia sư AI, đánh giá câu trả lời và ghi nhận các sự kiện trong quá trình học. Hệ thống dùng ba agent: **Tutor** trả lời câu hỏi, **Evaluator** nhận xét câu trả lời, và **Facilitator** chủ động hỗ trợ dựa trên ngữ cảnh hoạt động.

## Chức năng

- Nhập bài tập và câu trả lời trong workspace; lưu và tiếp tục các phiên học trước.
- Trò chuyện với AI Tutor và yêu cầu AI đánh giá câu trả lời.
- Ghi nhận các sự kiện như bắt đầu/kết thúc phiên, gửi tin nhắn, chỉnh sửa câu trả lời, sao chép/dán và chuyển tab.
- Hiển thị cảnh báo chẩn đoán và dòng thời gian hoạt động trong Control Panel.
- Lưu sự kiện và writing snapshots thành JSONL trong `backend-node/data/`.

## Kiến trúc

```text
React frontend (localhost:3000)
        │ Socket.IO / HTTP
        ▼
Node.js backend (localhost:3001)
        │ HTTP POST /api/ai-chat
        ▼
FastAPI + LangGraph (localhost:8000)
        ├── Tutor agent
        ├── Evaluator agent
        └── Facilitator agent
```

FastAPI dùng PostgreSQL để lưu checkpoint của LangGraph. Các agent gọi mô hình qua Groq. Node.js lưu interaction events và writing snapshots dưới dạng JSON Lines.

## Yêu cầu

- Node.js và npm
- Python 3.10 trở lên
- PostgreSQL có thể truy cập từ máy chạy backend Python
- Groq API key

## Cài đặt

### 1. Cấu hình backend Python

Mở PowerShell ở thư mục gốc của repository:

```powershell
cd backend-python
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Tạo file `backend-python/.env` với thông tin kết nối của bạn:

```env
GROQ_API_KEY=your_groq_api_key
DATABASE_URL=postgresql://username:password@localhost:5432/database_name
```

Không commit file `.env` lên GitHub. Thay các giá trị mẫu bằng thông tin thật của môi trường bạn.

### 2. Cài đặt Node.js backend

Trong một cửa sổ PowerShell khác, từ thư mục gốc:

```powershell
cd backend-node
npm install
```

### 3. Cài đặt frontend

Trong cửa sổ PowerShell thứ ba, từ thư mục gốc:

```powershell
cd frontend
npm install
```

## Chạy ứng dụng

Khởi chạy mỗi thành phần trong một cửa sổ PowerShell riêng. Chạy Python trước để AI backend sẵn sàng nhận yêu cầu:

```powershell
# Cửa sổ 1 — từ thư mục repository
cd backend-python
.venv\Scripts\Activate.ps1
python main.py
```

```powershell
# Cửa sổ 2 — từ thư mục repository
cd backend-node
npm run dev
```

```powershell
# Cửa sổ 3 — từ thư mục repository
cd frontend
npm start
```

Mở [http://localhost:3000](http://localhost:3000) trong trình duyệt. Node.js backend chạy tại `http://localhost:3001`; FastAPI chạy tại `http://localhost:8000`.

## Cấu trúc thư mục

```text
.
├── backend-node/       # Express, Socket.IO, event logging và writing snapshots
├── backend-python/     # FastAPI, LangGraph và các AI agents
│   ├── agents/         # Tutor, Evaluator, Facilitator
│   └── core/           # State và graph điều phối agent
└── frontend/           # Giao diện React
```

## Lưu ý

- Cài dependencies riêng trong `backend-node` và `frontend`; không đưa `node_modules`, `.venv` hoặc `__pycache__` lên Git.
- `backend-node/data/` được tạo khi ứng dụng ghi sự kiện hoặc writing snapshots. Sao lưu thư mục này nếu cần giữ dữ liệu cục bộ.
- Cấu hình hiện tại dùng các địa chỉ `localhost` và cổng cố định trong mã nguồn; cần cập nhật cấu hình nếu chạy các thành phần trên máy hoặc môi trường khác nhau.
