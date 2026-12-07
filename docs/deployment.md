# Публикация West India Awards

GitHub Pages размещает сайт, Cloudflare Worker принимает голоса и проверяет вход. Публикация состоит из двух workflows в разделе **Actions**.

## Однократная настройка

В Cloudflare открой **Workers & Pages** и найди свой поддомен `workers.dev`. Для воркера `west-india-awards` адрес будет `https://west-india-awards.<поддомен>.workers.dev`. Создай API-токен для этого аккаунта по шаблону **Edit Cloudflare Workers** и добавь право **D1 Edit**.

В GitHub открой **Settings → Developer settings → OAuth Apps**. Создай OAuth App **West India Awards**.

- **Homepage URL** — адрес GitHub Pages. Для репозитория `owner/west-india-awards` это `https://owner.github.io/west-india-awards/`.
- **Authorization callback URL** — адрес Worker с путём `/auth/github/callback`.

В репозитории открой **Settings → Secrets and variables → Actions**.

| Где | Имя | Значение |
|---|---|---|
| Variables | `AWARDS_API_ORIGIN` | Адрес Worker, без пути |
| Variables | `CLOUDFLARE_ACCOUNT_ID` | Идентификатор аккаунта Cloudflare |
| Variables | `AWARDS_OAUTH_CLIENT_ID` | Client ID OAuth App |
| Secrets | `CLOUDFLARE_API_TOKEN` | Токен Cloudflare для Workers и D1 |
| Secrets | `AWARDS_OAUTH_CLIENT_SECRET` | Client Secret OAuth App |

По умолчанию право открыть админку получает владелец личного репозитория. Для репозитория организации или другого аккаунта организатора установи переменную `AWARDS_ADMIN_IDS` со списком числовых GitHub ID через запятую. При использовании другого адреса сайта добавь `AWARDS_SITE_URL` с полным HTTPS-адресом.

В **Settings → Pages → Build and deployment → Source** выбери **GitHub Actions**.

## Запуск

1. Открой **Actions → Deploy voting API → Run workflow**. Workflow найдёт или создаст базу D1, применит миграции и опубликует Worker.
2. Запусти **Deploy West India Awards**. Он соберёт GitHub Pages с адресом опубликованного API.
3. Открой сайт, войди через GitHub и проверь, что появилась кнопка «Админка». Отбор начинается после нажатия «Открыть отбор».

Если основная ветка называется иначе, чем `main`, измени ветку в `.github/workflows/pages.yml`.

## Локальная проверка

`npm test` запускает тесты без реальных аккаунтов. `npm run demo` собирает автономный HTML. `npm run build` создаёт каталог `dist/pages` для GitHub Pages.

[Настройка GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub OAuth Apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) · [Cloudflare Workers в GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
