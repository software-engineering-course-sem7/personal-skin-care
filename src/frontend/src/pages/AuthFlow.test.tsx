// @vitest-environment jsdom

import App from '@/App'
import { api } from '@/shared/api/client'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/shared/api/config', () => ({
  API_BASE_URL: '',
  USE_MOCK_ANALYSIS: false,
  IS_LIVE_MODE: true,
}))

const originalAdapter = api.defaults.adapter
const tokens = { access_token: 'test-access', refresh_token: 'test-refresh', token_type: 'Bearer' }
const refreshed = { ...tokens, access_token: 'new-access', refresh_token: 'new-refresh' }
const profile = { email: 'test@example.com', name: 'Тестовый Пользователь' }

function respond(config: InternalAxiosRequestConfig, status: number, data?: unknown) {
  const response = { config, status, data, statusText: '', headers: {} }
  if (status >= 400) throw new AxiosError('Request failed', undefined, config, undefined, response)
  return response
}

function mockBackend(handle: (config: InternalAxiosRequestConfig) => ReturnType<typeof respond> | Promise<ReturnType<typeof respond>>) {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => handle(config))
  api.defaults.adapter = adapter
  return adapter
}

function seedSession() {
  localStorage.setItem('access_token', tokens.access_token)
  localStorage.setItem('refresh_token', tokens.refresh_token)
  sessionStorage.setItem('last_analysis_id', 'private-analysis')
}

function submitLogin(password: string) {
  fireEvent.change(screen.getByPlaceholderText('Почта'), { target: { value: profile.email } })
  fireEvent.change(screen.getByPlaceholderText('Пароль'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: 'Войти' }))
}

function expectLoggedOut() {
  expect(localStorage.getItem('access_token')).toBeNull()
  expect(localStorage.getItem('refresh_token')).toBeNull()
  expect(sessionStorage.getItem('last_analysis_id')).toBeNull()
}

beforeEach(() => window.history.replaceState(null, '', '/login'))

afterEach(() => {
  cleanup()
  api.defaults.adapter = originalAdapter
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

it('входит с корректными данными и открывает /upload', async () => {
  const backend = mockBackend((config) => respond(config, 200, tokens))
  render(<App />)
  submitLogin('Correct2026!')
  await waitFor(() => expect(location.pathname).toBe('/upload'))
  expect(backend.mock.calls[0][0].url).toBe('/auth/login')
  expect(localStorage.getItem('access_token')).toBe(tokens.access_token)
  expect(localStorage.getItem('refresh_token')).toBe(tokens.refresh_token)
})

it('показывает ошибку входа без навигации, сессии, refresh и повтора, затем принимает верный пароль', async () => {
  const consoleError = vi.spyOn(console, 'error')
  const backend = mockBackend((config) =>
    JSON.parse(config.data).password === 'Correct2026!'
      ? respond(config, 200, tokens)
      : respond(config, 401, { code: 'INVALID_CREDENTIALS' }),
  )
  render(<App />)
  const passwordInput = screen.getByPlaceholderText('Пароль')
  submitLogin('Wrong2026!')
  await screen.findByText('Неверная почта или пароль')
  expect(screen.getByPlaceholderText('Пароль')).toBe(passwordInput)
  expect(location.pathname).toBe('/login')
  expect(backend.mock.calls.map(([request]) => request.url)).toEqual(['/auth/login'])
  expect(consoleError).not.toHaveBeenCalled()
  expectLoggedOut()

  submitLogin('Correct2026!')
  await waitFor(() => expect(location.pathname).toBe('/upload'))
  expect(backend.mock.calls.map(([request]) => request.url)).toEqual(['/auth/login', '/auth/login'])
})

it.each([200, 401, 500, 'network'] as const)('очищает сессию и закрывает защищённые маршруты при ответе выхода %s', async (status) => {
  seedSession()
  window.history.replaceState(null, '', '/settings')
  const backend = mockBackend((config) => {
    if (config.url === '/users/me') return respond(config, 200, profile)
    expect(config.url).toBe('/auth/logout')
    expect(config.headers.Authorization).toBe('Bearer test-access')
    expect(JSON.parse(config.data)).toEqual({ refresh_token: tokens.refresh_token })
    if (status === 'network') throw new AxiosError('Network Error', 'ERR_NETWORK', config)
    return respond(config, status)
  })
  render(<App />)
  await screen.findByDisplayValue(profile.email)
  fireEvent.click(screen.getByRole('button', { name: 'Выход' }))
  await screen.findByRole('heading', { name: 'Вход' })
  await waitFor(() => expect(backend.mock.calls.map(([config]) => config.url)).toEqual([
    '/users/me', '/auth/logout',
  ]))
  expectLoggedOut()

  for (const path of ['/upload', '/settings', '/history', '/result/test-id']) {
    cleanup()
    window.history.replaceState(null, '', path)
    render(<App />)
    await waitFor(() => expect(location.pathname).toBe('/login'))
    expect(screen.getByRole('heading', { name: 'Вход' })).toBeTruthy()
  }
})

it('обновляет истёкший access, объединяет параллельные refresh и повторяет защищённые запросы', async () => {
  seedSession()
  const backend = mockBackend((config) => {
    if (config.url === '/auth/refresh') return respond(config, 200, refreshed)
    if (config.headers.Authorization === 'Bearer new-access') return respond(config, 200, profile)
    return respond(config, 401, { code: 'INVALID_TOKEN' })
  })
  await Promise.all([api.get('/users/me'), api.get('/analyses')])
  expect(backend.mock.calls.map(([request]) => request.url)).toEqual([
    '/users/me', '/analyses', '/auth/refresh', '/users/me', '/analyses',
  ])
  expect(localStorage.getItem('refresh_token')).toBe(refreshed.refresh_token)
})

it('не обновляет сессию при неверном действующем пароле', async () => {
  seedSession()
  const backend = mockBackend((config) => respond(config, 401, { code: 'INVALID_CREDENTIALS' }))
  await expect(api.patch('/users/me/password')).rejects.toMatchObject({
    response: { status: 401 },
  })
  expect(backend).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem('access_token')).toBe(tokens.access_token)
  expect(localStorage.getItem('refresh_token')).toBe(tokens.refresh_token)
})

it.each([200, 401])('игнорирует завершившийся после выхода refresh с ответом %s', async (status) => {
  seedSession()
  window.history.replaceState(null, '', '/settings')
  let finishRefresh!: () => void
  const pending = new Promise<void>((resolve) => { finishRefresh = resolve })
  const backend = mockBackend(async (config) => {
    if (config.url === '/users/me') return respond(config, 200, profile)
    if (config.url === '/auth/logout') return respond(config, 204)
    if (config.url === '/auth/refresh') {
      await pending
      return respond(config, status, refreshed)
    }
    return respond(config, 401, { code: 'INVALID_TOKEN' })
  })
  render(<App />)
  await screen.findByDisplayValue(profile.email)
  const request = api.get('/analyses').catch((error: unknown) => error)
  await waitFor(() => expect(backend.mock.calls.some(([config]) => config.url === '/auth/refresh')).toBe(true))
  fireEvent.click(screen.getByRole('button', { name: 'Выход' }))
  await screen.findByRole('heading', { name: 'Вход' })
  await act(async () => {
    finishRefresh()
    expect(await request).toBeInstanceOf(AxiosError)
  })
  expectLoggedOut()
  expect(backend.mock.calls.map(([config]) => config.url)).toEqual([
    '/users/me', '/analyses', '/auth/refresh', '/auth/logout',
  ])
})
