// @vitest-environment jsdom

import { api } from '@/shared/api/client'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SettingsPage from './SettingsPage'

vi.mock('@/shared/api/config', () => ({
  API_BASE_URL: '',
  USE_MOCK_ANALYSIS: false,
  IS_LIVE_MODE: true,
}))

const passwordPath = '/users/me/password'
const user = {
  id: 'test-user',
  email: 'test@example.com',
  name: 'Тестовый Пользователь',
  birth_date: null,
  gender: null,
}
const originalAdapter = api.defaults.adapter

function respond(config: InternalAxiosRequestConfig, status: number, data?: unknown): AxiosResponse {
  const response = { config, status, data, statusText: '', headers: {} }
  if (status >= 400) {
    throw new AxiosError('Request failed', AxiosError.ERR_BAD_REQUEST, config, undefined, response)
  }
  return response
}

function mockBackend(
  passwordResponse: (config: InternalAxiosRequestConfig) => AxiosResponse | Promise<AxiosResponse> =
    (config) => respond(config, 204),
) {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
    if (config.method === 'patch' && config.url === passwordPath) return passwordResponse(config)
    if (config.url === '/users/me') return respond(config, 200, user)
    throw new Error('Unexpected HTTP request')
  })
  api.defaults.adapter = adapter
  return adapter
}

async function openSettings() {
  render(
    <BrowserRouter>
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/login" element={<h1>Вход</h1>} />
      </Routes>
    </BrowserRouter>,
  )
  await screen.findByDisplayValue(user.email)
  return userEvent.setup()
}

async function fillPasswords(
  ui: ReturnType<typeof userEvent.setup>,
  current = 'Skin2026!',
  next = 'NewSkin2027!',
  repeat = next,
) {
  await ui.type(screen.getByLabelText('Действующий пароль'), current)
  await ui.type(screen.getByLabelText('Новый пароль', { exact: true }), next)
  await ui.type(screen.getByLabelText('Повтор нового пароля'), repeat)
}

function expectSessionPreserved() {
  expect(localStorage.getItem('access_token')).toBe('test-access')
  expect(localStorage.getItem('refresh_token')).toBe('test-refresh')
  expect(window.location.pathname).toBe('/settings')
  expect(screen.queryByRole('heading', { name: 'Вход' })).toBeNull()
}

beforeEach(() => {
  window.history.replaceState(null, '', '/settings')
  localStorage.setItem('access_token', 'test-access')
  localStorage.setItem('refresh_token', 'test-refresh')
})

afterEach(() => {
  cleanup()
  api.defaults.adapter = originalAdapter
  localStorage.clear()
})

describe('Смена пароля в настройках', () => {
  it('отправляет только два пароля, очищает поля и сохраняет сессию', async () => {
    const adapter = mockBackend()
    const ui = await openSettings()
    await fillPasswords(ui)
    await ui.click(screen.getByRole('button', { name: 'Изменить пароль' }))

    expect((await screen.findByRole('status')).textContent).toBe('Пароль успешно изменён')
    expect(adapter.mock.calls.map(([config]) => [config.method, config.url])).toEqual([
      ['get', '/users/me'],
      ['patch', passwordPath],
    ])
    const request = adapter.mock.calls[1][0]
    expect(JSON.parse(request.data)).toEqual({
      current_password: 'Skin2026!',
      new_password: 'NewSkin2027!',
    })
    expect(request.headers.Authorization).toBe('Bearer test-access')
    for (const label of ['Действующий пароль', 'Новый пароль', 'Повтор нового пароля']) {
      expect(screen.getByLabelText<HTMLInputElement>(label, { exact: true }).value).toBe('')
    }
    expectSessionPreserved()
  })

  it('передаёт 401 INVALID_CREDENTIALS форме без refresh и позволяет повторить попытку', async () => {
    const adapter = mockBackend((config) =>
      JSON.parse(config.data).current_password === 'Skin2026!'
        ? respond(config, 204)
        : respond(config, 401, { code: 'INVALID_CREDENTIALS', message: 'invalid credentials' }),
    )
    const ui = await openSettings()
    await fillPasswords(ui, 'Wrong2026!')
    const submit = screen.getByRole('button', { name: 'Изменить пароль' })
    await ui.click(submit)

    await screen.findByText('Неверный действующий пароль')
    expect(adapter.mock.calls.map(([config]) => config.url)).toEqual(['/users/me', passwordPath])
    expectSessionPreserved()

    const current = screen.getByLabelText('Действующий пароль')
    await ui.clear(current)
    await ui.type(current, 'Skin2026!')
    await ui.click(submit)
    await screen.findByText('Пароль успешно изменён')
    expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([
      '/users/me', passwordPath, passwordPath,
    ])
    expectSessionPreserved()
  })

  it('не отправляет запрос при пустых обязательных полях', async () => {
    const adapter = mockBackend()
    const ui = await openSettings()
    await ui.click(screen.getByRole('button', { name: 'Изменить пароль' }))

    for (const message of ['Укажите действующий пароль', 'Укажите новый пароль', 'Повторите новый пароль']) {
      expect(screen.getByText(message)).toBeDefined()
    }
    expect(adapter).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Пароли не совпадают', 'NewSkin2027!', 'Different2027!'],
    ['Пароль должен быть не менее 6 символов', 'Ab1!', 'Ab1!'],
    ['Новый пароль должен занимать не более 72 байт', 'я'.repeat(37), 'я'.repeat(37)],
  ])('отклоняет некорректные данные с сообщением «%s»', async (message, next, repeat) => {
    const adapter = mockBackend()
    const ui = await openSettings()
    await fillPasswords(ui, 'Skin2026!', next, repeat)
    await ui.click(screen.getByRole('button', { name: 'Изменить пароль' }))

    expect(screen.getByText(message)).toBeDefined()
    expect(adapter).toHaveBeenCalledTimes(1)
  })

  it('сохраняет профиль независимо от данных формы пароля', async () => {
    const adapter = mockBackend()
    const ui = await openSettings()
    await ui.type(screen.getByLabelText('Новый пароль', { exact: true }), 'short')
    const name = screen.getByPlaceholderText('Имя и фамилия')
    await ui.clear(name)
    await ui.type(name, 'Новое Имя')
    await ui.click(screen.getByRole('button', { name: 'Сохранить' }))

    await screen.findByText('Данные успешно обновлены')
    expect(adapter.mock.calls.map(([config]) => [config.method, config.url])).toEqual([
      ['get', '/users/me'],
      ['patch', '/users/me'],
    ])
    expect(JSON.parse(adapter.mock.calls[1][0].data).name).toBe('Новое Имя')
    expect(screen.getByLabelText<HTMLInputElement>('Новый пароль', { exact: true }).value).toBe('short')
  })

  it('блокирует повторную отправку, пока сервер обрабатывает запрос', async () => {
    let finishRequest!: () => void
    const pending = new Promise<void>((resolve) => { finishRequest = resolve })
    const adapter = mockBackend(async (config) => {
      await pending
      return respond(config, 204)
    })
    const ui = await openSettings()
    await fillPasswords(ui)
    await ui.click(screen.getByRole('button', { name: 'Изменить пароль' }))

    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Изменение...' })
    expect(submit.disabled).toBe(true)
    if (!submit.form) throw new Error('Password form missing')
    fireEvent.submit(submit.form)
    finishRequest()
    await screen.findByText('Пароль успешно изменён')
    expect(adapter).toHaveBeenCalledTimes(2)
  })
})

it.each([
  ['get', '/users/me', 'INVALID_TOKEN'],
  ['patch', passwordPath, 'INVALID_TOKEN'],
  ['patch', '/users/me', 'INVALID_CREDENTIALS'],
])('обновляет токены и повторяет %s %s при %s', async (method, url, code) => {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
    if (config.url === '/auth/refresh') {
      expect(JSON.parse(config.data)).toEqual({ refresh_token: 'test-refresh' })
      return respond(config, 200, { access_token: 'new-access', refresh_token: 'new-refresh' })
    }
    return config.headers.Authorization === 'Bearer new-access'
      ? respond(config, 204)
      : respond(config, 401, { code })
  })
  api.defaults.adapter = adapter

  expect((await api.request({ method, url })).status).toBe(204)
  expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([url, '/auth/refresh', url])
  expect(localStorage.getItem('access_token')).toBe('new-access')
  expect(localStorage.getItem('refresh_token')).toBe('new-refresh')
  expect(window.location.pathname).toBe('/settings')
})
