# SAP AI Agent

AI-агент для работы с SAP через протокол ADT (как Eclipse), на базе **NestJS + Groq LLM**.

## Быстрый старт

### 1. Установи зависимости
```bash
npm install
```

### 2. Настрой `.env`
```bash
cp .env.example .env
# Отредактируй .env своими данными
```

Параметры:
| Переменная | Описание |
|---|---|
| `GROQ_API_KEY` | Ключ с [console.groq.com](https://console.groq.com) |
| `GROQ_MODEL` | Модель (по умолчанию `llama-3.3-70b-versatile`) |
| `SAP_HOST` | URL SAP системы (`https://host:8000`) |
| `SAP_CLIENT` | Мандант SAP (`100`, `200` и т.д.) |
| `SAP_USERNAME` | Твой SAP логин |
| `SAP_PASSWORD` | Твой SAP пароль |
| `SAP_IGNORE_SSL` | `true` если self-signed сертификат |

### 3. Подними VPN

Убедись, что VPN активен и SAP_HOST доступен.

### 4. Запусти агента
```bash
npm run start:dev
```

Открой браузер: **http://localhost:3000**

---

## Что умеет агент

| Действие | Описание |
|---|---|
| `sap_connect` | Подключение к SAP, получение CSRF токена |
| `sap_read_source` | Чтение исходника ABAP объекта |
| `sap_write_source` | Запись нового кода |
| `sap_activate` | Активация объекта |
| `sap_search_objects` | Поиск объектов по маске (как Ctrl+Shift+A) |
| `sap_get_package` | Список объектов в пакете |
| `sap_run_program` | Запуск программы |
| `sap_check_syntax` | Проверка синтаксиса |
| `sap_get_short_dumps` | Чтение дампов ST22 |
| `sap_get_system_log` | Системный лог SM21 |
| `sap_get_object_properties` | Метаданные объекта |

## ADT Object Types (справочник)

```
programs/programs   — ABAP программы
oo/classes          — Классы (ZCL_*)
includes            — Include-файлы
functions/groups    — Группы функций
ddic/tables         — Таблицы словаря
```

## Структура проекта

```
src/
  sap-adt/
    sap-adt.service.ts   — HTTP клиент к SAP ADT
    sap-adt.tools.ts     — Tool definitions для LLM
  llm/
    llm.service.ts       — Groq API клиент
  agent/
    agent.service.ts     — ReAct loop (Thought→Action→Observation)
  chat/
    chat.controller.ts   — REST API + SSE стриминг
public/
  index.html             — Веб-чат интерфейс
```
