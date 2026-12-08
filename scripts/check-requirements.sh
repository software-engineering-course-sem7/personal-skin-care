#!/usr/bin/env bash
B=http://localhost:8080
FILES="$PWD/.check-results"
OUT="$FILES/lab6-rows.md"
S=$(date +%s)
A="a$S@example.com"; U2="b$S@example.com"; H="h$S@example.com"
P='Skin2026!'; NP='NewSkin2027!'

[ -f docker-compose.yaml ] || { echo "Запустите из папки personal-skin-care"; exit 1; }
[ -f .env ] || { echo "Нет файла .env"; exit 1; }
FACE="$PWD/scripts/fixtures/face.jpg"
[ -f "$FACE" ] || { echo "Нет $FACE"; exit 1; }

mkdir -p "$FILES" || exit 1
cp .env "$FILES/env.backup" || exit 1
restore() { cp "$FILES/env.backup" .env; docker compose up -d backend ml-service >/dev/null 2>&1; }
trap restore EXIT

sql() { docker compose exec -T postgres psql -U postgres -d skin_service -tAc "$1" | tr -d '\r'; }
# req METHOD PATH TOKEN [JSON] -> CODE, BODY
req() {
  local args=(-s -m 30 -w $'\n%{http_code}' -X "$1" "$B$2")
  [ -n "$3" ] && args+=(-H "Authorization: Bearer $3")
  [ -n "$4" ] && args+=(-H 'Content-Type: application/json' -d "$4")
  local r; r=$(curl "${args[@]}"); CODE=${r##*$'\n'}; BODY=${r%$'\n'*}
}
upload() { # TOKEN FILE
  local r; r=$(cd "$FILES" && curl -s -m 60 -w $'\n%{http_code}' -H "Authorization: Bearer $1" -F "photo=@$2" "$B/analyses")
  CODE=${r##*$'\n'}; BODY=${r%$'\n'*}
}
field() { echo "$BODY" | grep -o "\"$1\":\"[^\"]*\"" | head -1 | cut -d'"' -f4; }
count() { echo "$BODY" | grep -o '"photo_id"' | wc -l | tr -d ' '; }
register() { req POST /auth/register "" "{\"email\":\"$1\",\"password\":\"$P\",\"name\":\"Test User\"}"; }
login() { req POST /auth/login "" "{\"email\":\"$1\",\"password\":\"$2\"}"; }
wait_done() { # TOKEN ID
  for _ in $(seq 1 60); do req GET "/analyses/$2" "$1"; [ "$(field status)" != processing ] && return; sleep 2; done
}
wait_http() { for _ in $(seq 1 90); do [ "$(curl -s -o /dev/null -w '%{http_code}' "$1")" = 200 ] && return 0; sleep 2; done; return 1; }

# row REQ ДЕЙСТВИЕ ОЖИДАНИЕ УСЛОВИЕ(0=ок) НАБЛЮДЕНИЕ
FAILS=0
row() {
  local mark="Выполнено"; [ "$4" = 0 ] || { mark="НЕ выполнено"; FAILS=$((FAILS+1)); }
  echo "| $1 | $2 | $3 | $mark: $5 |" >> "$OUT"
  echo "$mark  $1: $5"
}
ok() { "$@" >/dev/null 2>&1; echo $?; }

: > "$OUT"
wait_http $B/health/ml || { echo "Приложение не готово: docker compose up --build -d app"; exit 1; }

echo "== Автотесты"
LOG="$FILES/lab6-tests.log"
docker compose run --build --rm -T -e NO_COLOR=1 tests sh -c 'cd /app/backend && go test -count=1 -v ./... && cd /app/frontend && npm test -- --testTimeout=20000' > "$LOG" 2>&1
T=$?
GO=$(grep -c '^--- PASS' "$LOG"); FE=$(grep -E '^ *Tests +' "$LOG" | tail -1 | tr -s ' ')
row "FR-2, FR-5, FR-7, FR-9 (интерфейс)" "Автотесты AuthFlow, ResultPage, HistoryPage, SettingsPage: командой docker compose run с --testTimeout=20000" "Все тесты проходят" $T "код завершения $T, Go PASS: $GO, frontend:$FE"

echo "== FR-1, FR-2"
register "$A"; c1=$CODE; TA=$(field access_token); RA=$(field refresh_token)
register "$A"; c2=$CODE
req POST /auth/register "" "{\"email\":\"bad-address\",\"password\":\"$P\",\"name\":\"Test\"}"; c3=$CODE
row "FR-1 / US-1" "API: регистрация нового адреса, повтор, почта без @" "2xx; 409; 400" $(ok test "${c1:0:1}$c2$c3" = 2409400) "$c1; $c2; $c3"
login "$A" wrong-pass; c1=$CODE
login "$A" "$P"; c2=$CODE; TA=$(field access_token); RA=$(field refresh_token)
req POST /auth/logout "$TA" "{\"refresh_token\":\"$RA\"}"; c3=$CODE
req POST /auth/refresh "" "{\"refresh_token\":\"$RA\"}"; c4=$CODE
row "FR-2 / US-2, US-3" "API: неверный пароль, верный пароль, выход, refresh после выхода" "401; 200; 2xx; отказ" $(ok test "$c1$c2${c3:0:1}" = 4012002 -a "${c4:0:1}" != 2) "$c1; $c2; $c3; $c4"
login "$A" "$P"; TA=$(field access_token)

echo "== FR-3"
req PATCH /users/me "$TA" '{"name":"New Name","birth_date":"2000-01-02T00:00:00Z","gender":"female"}'
req GET /users/me "$TA"
row "FR-3 / US-4" "API: изменить имя, дату, пол и прочитать профиль" "Новые значения" $(ok test "$(field name)|$(field gender)|$(field birth_date | cut -c1-10)" = "New Name|female|2000-01-02") "имя $(field name), пол $(field gender), дата $(field birth_date)"
req PATCH /users/me "$TA" '{"email":"bad-address"}'; c1=$CODE; req GET /users/me "$TA"
row "FR-3 / US-4" "API: сохранить почту без @" "400, почта прежняя" $(ok test "$c1|$(field email)" = "400|$A") "ответ $c1, почта $(field email)"
req PATCH /users/me "$TA" '{"birth_date":null,"gender":null}'; req GET /users/me "$TA"
G=$(field gender); D=$(field birth_date)
row "FR-3 / US-4" "API: очистить дату и пол (так делает форма)" "Поля пусты" $(ok test -z "$G$D") "пол '${G:-пусто}', дата '${D:-пусто}'"

echo "== FR-4, FR-5, FR-6"
echo text > "$FILES/bad.txt"
upload "$TA" "$FACE"; c1=$CODE; ID=$(field id)
upload "$TA" bad.txt; c2=$CODE
row "FR-4 / US-5" "API: загрузить face.jpg и bad.txt" "202; 400" $(ok test "$c1$c2" = 202400) "$c1; $c2"
wait_done "$TA" "$ID"; ST=$(field status); SK=$(field skin_type)
row "FR-5 / US-6" "API: дождаться результата анализа" "completed и один из 4 типов" $(ok test "$ST" = completed -a -n "$SK") "$ST, $SK"
TITLES=$(sql "SELECT title FROM recommendations WHERE skin_type='$SK'")
NAMES=$(sql "SELECT i.name FROM skin_type_ingredients s JOIN ingredients i ON i.id=s.ingredient_id WHERE s.skin_type='$SK'")
nr=0; ni=0; bad=0
while IFS= read -r x; do [ -z "$x" ] && continue; nr=$((nr+1)); grep -qxF -- "$x" <<<"$TITLES" || bad=$((bad+1)); done <<<"$(echo "$BODY" | grep -o '"title":"[^"]*"' | cut -d'"' -f4)"
while IFS= read -r x; do [ -z "$x" ] && continue; ni=$((ni+1)); grep -qxF -- "$x" <<<"$NAMES" || bad=$((bad+1)); done <<<"$(echo "$BODY" | sed 's/.*"ingredients"://' | grep -o '"name":"[^"]*"' | cut -d'"' -f4)"
row "FR-6 / US-8" "API: сравнить результат со справочником в БД для типа $SK" "Непустые списки того же типа" $(ok test $nr -gt 0 -a $ni -gt 0 -a $bad -eq 0) "рекомендаций $nr, ингредиентов $ni, несовпадений $bad"
docker compose stop ml-service >/dev/null 2>&1
upload "$TA" "$FACE"; FID=$(field id); wait_done "$TA" "$FID"
ST=$(field status); SK=$(field skin_type)
row "FR-5 / US-7" "API: остановить ml-service и загрузить фото" "failed, без типа и рекомендаций" $(ok test "$ST" = failed -a -z "$SK" -a -z "$(field title)") "$ST, тип '${SK:-нет}'"
docker compose start ml-service >/dev/null 2>&1; wait_http $B/health/ml

echo "== FR-7"
register "$H"; TH=$(field access_token)
req GET "/analyses?offset=0&limit=100" "$TH"; n0=$(count)
sql "WITH p AS (INSERT INTO photos (user_id, object_key) SELECT u.id, 'test/lab6/' || g FROM users u, generate_series(1,105) g WHERE u.email='$H' RETURNING id) INSERT INTO analyses (photo_id,status,skin_type) SELECT id,'completed','normal' FROM p" >/dev/null
req GET "/analyses?offset=0&limit=100" "$TH"; n1=$(count)
req GET "/analyses?offset=100&limit=100" "$TH"; n2=$(count); LAST=$(field id)
req GET "/analyses/$LAST" "$TH"; c1=$CODE
row "FR-7 / US-10, US-11" "API: пустая история, затем 105 записей, две страницы, открыть запись после сотой" "0; 100 и 5; 200 (фильтры проверяет HistoryPage.test.tsx)" $(ok test "$n0 $n1 $n2 $c1" = "0 100 5 200") "$n0; $n1 и $n2; $c1"

echo "== NFR-3"
register "$U2"; TB=$(field access_token)
req GET /users/me ""; c1=$CODE; req GET /analyses ""; c2=$CODE
req GET /analyses "$TB"; n=$(count)
req GET "/analyses/$ID" "$TB"; c3=$CODE; req DELETE "/analyses/$ID" "$TB"; c4=$CODE
req GET /users/me "$TA"; leak=$(echo "$BODY" | grep -ci password)
HASH=$(sql "SELECT left(password_hash,2) FROM users WHERE email='$A'")
row "NFR-3" "API: без токена; пользователь B читает и удаляет анализ A; профиль и хеш в БД" "401, 401; 0 записей; 403, 403; без пароля; bcrypt" $(ok test "$c1 $c2 $n $c3 $c4 $leak $HASH" = '401 401 0 403 403 0 $2') "$c1, $c2; записей $n; $c3, $c4; упоминаний password: $leak; префикс хеша $HASH"
sed -i 's/^MINIO_PRESIGN_TTL_MINUTES=.*/MINIO_PRESIGN_TTL_MINUTES=1/' .env
docker compose up -d backend >/dev/null 2>&1; wait_http $B/health
req GET "/analyses/$ID" "$TA"; URL=$(field file_url | sed 's/\\u0026/\&/g')
c1=$(curl -s -o /dev/null -w '%{http_code}' "$URL"); echo "жду 70 секунд..."; sleep 70
c2=$(curl -s -o /dev/null -w '%{http_code}' "$URL")
row "NFR-3" "Ссылка на фото с TTL 1 минута: сразу и через 70 с" "200; 403" $(ok test "$c1$c2" = 200403) "$c1; $c2"
cp "$FILES/env.backup" .env; docker compose up -d backend >/dev/null 2>&1

echo "== NFR-4, NFR-5"
codes=""; for p in health health/db health/storage health/ml; do wait_http $B/$p; codes="$codes $(curl -s -o /dev/null -w '%{http_code}' $B/$p)"; done
ui=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:5173)
row "NFR-4" "Запуск через Compose: порт 5173 и четыре health" "200 везде" $(ok test "$ui$codes" = "200 200 200 200 200") "интерфейс $ui, health$codes"
docker compose restart >/dev/null 2>&1; wait_http $B/health/ml
login "$A" "$P"; c1=$CODE; TA=$(field access_token)
req GET "/analyses/$ID" "$TA"; ST=$(field status); URL=$(field file_url | sed 's/\\u0026/\&/g')
c2=$(curl -s -o /dev/null -w '%{http_code}' "$URL")
row "NFR-5" "docker compose restart, повторный вход, чтение анализа и фото" "200; completed; 200" $(ok test "$c1 $ST $c2" = "200 completed 200") "$c1; $ST; $c2"

echo "== FR-8, FR-9"
KEY=$(sql "SELECT p.object_key FROM analyses a JOIN photos p ON p.id=a.photo_id WHERE a.id='$ID'")
before=$(ok docker compose exec -T minio sh -c "test -e /bitnami/minio/data/images/$KEY")
req DELETE "/analyses/$ID" "$TA"; c1=$CODE; req GET "/analyses/$ID" "$TA"; c2=$CODE
after=$(ok docker compose exec -T minio sh -c "test -e /bitnami/minio/data/images/$KEY")
row "FR-8 / US-13" "API: удалить анализ, прочитать снова, проверить файл в MinIO" "204; 404; файл был и исчез" $(ok test "$c1 $c2 $before" = "204 404 0" -a "$after" != 0) "$c1; $c2; до удаления $([ $before = 0 ] && echo есть || echo нет), после $([ $after = 0 ] && echo есть || echo нет)"
req PATCH /users/me/password "$TA" "{\"current_password\":\"wrong-pass\",\"new_password\":\"$NP\"}"; c1=$CODE
req PATCH /users/me/password "$TA" "{\"current_password\":\"$P\",\"new_password\":\"$NP\"}"; c2=$CODE
login "$A" "$P"; c3=$CODE; login "$A" "$NP"; c4=$CODE
row "FR-9 / US-12" "API: неверный действующий пароль, смена, вход со старым и новым" "401; 204; 401; 200" $(ok test "$c1 $c2 $c3 $c4" = "401 204 401 200") "$c1; $c2; $c3; $c4"

sql "DELETE FROM users WHERE email='$H'" >/dev/null
echo
echo "Не выполнено проверок: $FAILS"
echo "Дата: $(date +%d.%m.%Y), коммит: $(git rev-parse --short HEAD)" | tee -a "$FILES/lab6-info.txt"
echo "Строки таблицы: $OUT"
