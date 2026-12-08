// @vitest-environment jsdom

import { api } from '@/shared/api/client'
import { formatAnalysisDate } from '@/shared/api/mappers'
import type { AnalysisDetail } from '@/shared/api/types'
import type { InternalAxiosRequestConfig } from 'axios'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ResultPage from './ResultPage'

vi.mock('@/shared/api/config', () => ({
  API_BASE_URL: '',
  USE_MOCK_ANALYSIS: false,
  IS_LIVE_MODE: true,
}))

const originalAdapter = api.defaults.adapter
const date = '2026-12-07T12:00:00Z'
const timeoutMessage = 'Анализ занимает больше времени, чем обычно. Проверьте результат позже в истории'
const failedMessage = 'Не удалось обработать изображение. Проверьте качество фото и попробуйте снова.'

function installBackend(
  load: (id: string) => AnalysisDetail['status'] | Promise<AnalysisDetail['status']>,
  skinType: AnalysisDetail['skin_type'] = 'dry',
) {
  const backend = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    config, status: 200, statusText: '', headers: {},
    data: {
      id: config.url?.split('/').at(-1),
      status: await load(config.url?.split('/').at(-1) ?? ''),
      skin_type: skinType,
      created_at: date,
      analysis_data: { description: 'Описание модели' },
      recommendations: [{ title: 'Увлажнение', description: 'Увлажнение' }],
      ingredients: [{ name: 'Пантенол' }],
    },
  }))
  api.defaults.adapter = backend
  return backend
}

function openResult() {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={['/result/first']}>
        <Link to="/result/second">Другой анализ</Link>
        <Routes>
          <Route path="/result/:id" element={<ResultPage />} />
          <Route path="/history" element={<Link to="/result/first">Открыть снова</Link>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  )
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  api.defaults.adapter = originalAdapter
})

it.each([
  ['dry', 'Сухая кожа'], ['normal', 'Нормальная кожа'],
  ['oily', 'Жирная кожа'], ['combination', 'Комбинированная кожа'],
] as const)('опрашивает processing и показывает completed с типом %s', async (type, label) => {
  let status: AnalysisDetail['status'] = 'processing'
  const backend = installBackend(() => status, type)
  openResult()
  await advance(0)
  expect(screen.getByLabelText('Loading')).toBeTruthy()
  expect(backend).toHaveBeenCalledTimes(1)
  status = 'completed'
  await advance(2500)
  expect(screen.getByText('Готово')).toBeTruthy()
  expect(screen.getByText(label)).toBeTruthy()
  expect(screen.getByText(formatAnalysisDate(date))).toBeTruthy()
  expect(screen.getByText('Увлажнение')).toBeTruthy()
  expect(screen.getByText('Пантенол')).toBeTruthy()
  expect(screen.queryByLabelText('Loading')).toBeNull()
  await advance(120_000)
  expect(backend).toHaveBeenCalledTimes(2)
})

it('показывает failed сразу и скрывает даже переданные сервером рекомендации, ингредиенты и тип', async () => {
  const backend = installBackend(() => 'failed')
  openResult()
  await advance(0)
  expect(screen.getByText('Ошибка')).toBeTruthy()
  expect(screen.getByText(failedMessage)).toBeTruthy()
  for (const text of ['Тип кожи', 'Рекомендации', 'Ингредиенты', 'Сухая кожа']) {
    expect(screen.queryByText(text)).toBeNull()
  }
  await advance(120_000)
  expect(backend).toHaveBeenCalledTimes(1)
})

it('останавливается ровно на 120 секундах, делает только GET и загружает актуальное состояние при повторном открытии', async () => {
  let status: AnalysisDetail['status'] = 'processing'
  const backend = installBackend(() => status)
  openResult()
  await advance(119_999)
  expect(screen.queryByText(timeoutMessage)).toBeNull()
  expect(screen.getByLabelText('Loading')).toBeTruthy()
  expect(backend).toHaveBeenCalledTimes(48)
  await advance(1)
  expect(screen.getByText(timeoutMessage)).toBeTruthy()
  expect(screen.queryByLabelText('Loading')).toBeNull()
  await advance(30_000)
  expect(backend).toHaveBeenCalledTimes(48)
  expect(backend.mock.calls.every(([config]) => config.method === 'get' && config.url === '/analyses/first')).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'К истории' }))
  status = 'completed'
  fireEvent.click(screen.getByRole('link', { name: 'Открыть снова' }))
  await advance(0)
  expect(screen.getByText('Готово')).toBeTruthy()
  expect(backend).toHaveBeenCalledTimes(49)
})

it('отменяет зависший запрос по дедлайну и игнорирует его завершение', async () => {
  let finish!: (status: 'completed') => void
  const backend = installBackend(() => new Promise((resolve) => { finish = resolve }))
  openResult()
  await advance(120_000)
  expect(backend.mock.calls[0][0].signal?.aborted).toBe(true)
  expect(screen.getByText(timeoutMessage)).toBeTruthy()
  finish('completed')
  await advance(5000)
  expect(screen.queryByText('Готово')).toBeNull()
  expect(backend).toHaveBeenCalledTimes(1)
})

it('отменяет запрос первого ID и показывает только результат второго', async () => {
  let finish!: (status: 'failed') => void
  const backend = installBackend((id) =>
    id === 'first' ? new Promise((resolve) => { finish = resolve }) : 'completed',
  )
  openResult()
  await advance(0)
  fireEvent.click(screen.getByRole('link', { name: 'Другой анализ' }))
  await advance(0)
  expect(screen.getByText('Готово')).toBeTruthy()
  expect(backend.mock.calls[0][0].signal?.aborted).toBe(true)
  finish('failed')
  await advance(120_000)
  expect(screen.queryByText('Ошибка')).toBeNull()
  expect(screen.queryByText(timeoutMessage)).toBeNull()
  expect(backend.mock.calls.map(([config]) => config.url)).toEqual(['/analyses/first', '/analyses/second'])
})

it('очищает таймеры опроса при уходе со страницы', async () => {
  const backend = installBackend(() => 'processing')
  const view = openResult()
  await advance(0)
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
  await advance(120_000)
  expect(backend).toHaveBeenCalledTimes(1)
})

it('показывает ошибку загрузки и прекращает опрос после сетевой ошибки', async () => {
  const backend = installBackend(() => Promise.reject(new Error('Соединение потеряно')))
  openResult()
  await advance(0)
  expect(screen.getByText('Не удалось загрузить результат')).toBeTruthy()
  expect(screen.getByText('Соединение потеряно')).toBeTruthy()
  await advance(120_000)
  expect(backend).toHaveBeenCalledTimes(1)
})
