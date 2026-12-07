# Архитектура

## CR-1. Завершение смены пароля в настройках

Компоненты, задействованные в смене пароля ([разбор CR-1](02-validation.md#разбор-запроса-cr-1-завершение-смены-пароля-в-настройках)). Пунктирной рамкой выделены компоненты, изменённые в рамках CR-1. Подробности приведены в таблице под схемой.

```mermaid
flowchart TD
    U["<b>Пользователь</b><br/>Страница настроек /settings"] --> F["<b>Frontend</b><br/>Форма настроек"]
    F --> C["<b>Frontend</b><br/>API-клиент"]
    C -->|PATCH /users/me/password| B["<b>Backend</b><br/>Проверка действующего пароля и сохранение хеша нового"]
    B --> DB[("<b>PostgreSQL</b><br/>users.password_hash")]
    B -. "204 или ошибка" .-> C
    C -. "Результат" .-> F

    classDef changed stroke-width:3px,stroke-dasharray:6 4
    class F,C changed
```

| Компонент на схеме | Файл, функция или данные | Изменения |
| --- | --- | --- |
| Frontend, форма настроек | `src/frontend/src/pages/SettingsPage.tsx`, `handleChangePassword()` | Отдельная форма принимает действующий и новый пароли, проверяет повтор и вызывает `userApi.updatePassword()`. При неверном действующем пароле показывает ошибку и сохраняет сессию на странице настроек. |
| Frontend, API-клиент | `src/frontend/src/shared/api/userApi.ts`, `updatePassword()`<br/>`src/frontend/src/shared/api/client.ts`, перехватчик ответа | Метод `updatePassword()` отправляет `PATCH /users/me/password`. Перехватчик передаёт `401 INVALID_CREDENTIALS` от этой операции форме без обновления токенов. |
| Backend | `src/backend/internal/app/router.go`<br/>`src/backend/internal/handler/user.go`, `UpdateMyPassword()`<br/>`src/backend/internal/service/user.go`, `UpdatePassword()`<br/>`src/backend/internal/repository/postgres/user.go`, `UpdatePassword()` | Не требуются |
| PostgreSQL | `users.password_hash` | Не требуются |
