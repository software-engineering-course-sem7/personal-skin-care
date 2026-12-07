# Подготовка к демонстрации

## Запуск

Выполняйте команды из корня репозитория.

1. Создайте файл конфигурации окружения:

   ```bash
   cp .env.example .env
   ```

2. Скачайте файл весов модели `efficientnet_merged.pth` по [ссылке](https://drive.google.com/uc?export=download&id=1GaBZKCR4TTZ-C4sq8WmrKzEsPSTDfhO0) и поместите его в папку `src/ml-service/models/`.

3. Проверьте конфигурацию и запустите автотесты:

   ```bash
   docker compose config --quiet
   docker compose run --build --rm -T tests
   ```

4. После успешного завершения тестов запустите приложение:

   ```bash
   docker compose up --build app
   ```

   Миграции и загрузка начальных данных выполняются автоматически.

5. Откройте [приложение](http://localhost:5173), зарегистрируйте пользователя и загрузите фотографию лица в формате JPG или PNG размером не более 10 МиБ. Дождитесь результата анализа. Созданный анализ появится в истории.

## Остановка

В другом терминале из корня репозитория:

```bash
docker compose down
```

Данные PostgreSQL и MinIO сохранятся в Docker-томах.
