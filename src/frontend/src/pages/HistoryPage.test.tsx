// @vitest-environment jsdom

import { api } from '@/shared/api/client'
import type { AnalysisListItem } from '@/shared/api/types'
import type { InternalAxiosRequestConfig } from 'axios'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import HistoryPage from './HistoryPage'

vi.mock('@/shared/api/config', () => ({
  API_BASE_URL: '',
  USE_MOCK_ANALYSIS: false,
  IS_LIVE_MODE: true,
}))

const originalAdapter = api.defaults.adapter

function record(id: number, status: AnalysisListItem['status'] = 'completed'): AnalysisListItem {
  return {
    id: `analysis-${id}`,
    photo_id: `photo-${id}`,
    file_url: '',
    status,
    skin_type: status === 'completed' ? 'normal' : null,
    created_at: '2026-12-07T12:00:00Z',
    updated_at: '2026-12-07T12:00:00Z',
  }
}

function mockHistory(load: (offset: number, limit: number) => AnalysisListItem[]) {
  const backend = vi.fn(async (config: InternalAxiosRequestConfig) => {
    const data = config.method === 'delete' ? undefined : load(config.params.offset, config.params.limit)
    return { config, data, status: config.method === 'delete' ? 204 : 200, statusText: '', headers: {} }
  })
  api.defaults.adapter = backend
  return backend
}

function CurrentResult() {
  const { id } = useParams()
  return <h1>{id}</h1>
}

function openHistory() {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/history']}>
        <Routes>
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/result/:id" element={<CurrentResult />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  )
}

afterEach(() => {
  cleanup()
  api.defaults.adapter = originalAdapter
})

it.each([[0, [0]], [3, [0]], [100, [0, 100]], [150, [0, 100]]] as const)(
  'показывает все %s записей и завершает загрузку на короткой странице',
  async (size, offsets) => {
    const records = Array.from({ length: size }, (_, index) => record(index))
    const backend = mockHistory((offset, limit) => records.slice(offset, offset + limit))
    openHistory()
    if (size === 0) await screen.findByText('История пуста')
    else expect(await screen.findAllByRole('button', { name: 'Открыть' })).toHaveLength(size)
    expect(backend.mock.calls.map(([config]) => config.params)).toEqual(
      offsets.map((offset) => ({ offset, limit: 100 })),
    )
  },
)

it('фильтрует всю историю и открывает выбранную запись за пределами первых 100', async () => {
  const records = [
    ...Array.from({ length: 100 }, (_, index) => record(index)),
    record(100, 'processing'),
    record(101, 'failed'),
  ]
  const backend = mockHistory((offset, limit) => records.slice(offset, offset + limit))
  openHistory()
  expect(await screen.findAllByRole('button', { name: 'Открыть' })).toHaveLength(102)
  for (const [filter, count] of [['Готово', 100], ['В обработке', 1], ['Ошибка', 1], ['Все', 102]] as const) {
    fireEvent.click(screen.getByRole('button', { name: filter }))
    expect(screen.getAllByRole('button', { name: 'Открыть' })).toHaveLength(count)
    expect(screen.queryByText('История пуста')).toBeNull()
  }
  fireEvent.click(screen.getByRole('button', { name: 'Ошибка' }))
  fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
  await screen.findByRole('heading', { name: 'analysis-101' })
  expect(backend).toHaveBeenCalledTimes(2)
})

it('показывает пустой список при отсутствии выбранного состояния', async () => {
  mockHistory(() => [record(1)])
  openHistory()
  await screen.findByRole('button', { name: 'Открыть' })
  fireEvent.click(screen.getByRole('button', { name: 'Ошибка' }))
  expect(screen.getByText('История пуста')).toBeTruthy()
})

it('удаляет дубликаты с границы страниц, сохраняя порядок и доступ к последней записи', async () => {
  const backend = mockHistory((offset) => offset === 0
    ? Array.from({ length: 100 }, (_, index) => record(index))
    : [record(99), record(100)],
  )
  openHistory()
  const buttons = await screen.findAllByRole('button', { name: 'Открыть' })
  expect(buttons).toHaveLength(101)
  fireEvent.click(buttons[100])
  await screen.findByRole('heading', { name: 'analysis-100' })
  expect(backend).toHaveBeenCalledTimes(2)
})

it('останавливается, если очередная полная страница целиком повторяет предыдущую', async () => {
  const backend = mockHistory(() => Array.from({ length: 100 }, (_, index) => record(index)))
  openHistory()
  await screen.findByText('Не удалось загрузить историю')
  expect(backend).toHaveBeenCalledTimes(2)
})

it('показывает ошибку второй страницы и позволяет повторить получение списка', async () => {
  let shouldFail = true
  const backend = mockHistory((offset) => {
    if (offset === 0) return Array.from({ length: 100 }, (_, index) => record(index))
    if (shouldFail) throw new Error('Соединение потеряно')
    return [record(100, 'failed')]
  })
  openHistory()
  await screen.findByText('Соединение потеряно')
  expect(screen.queryByText('История пуста')).toBeNull()
  shouldFail = false
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
  expect(await screen.findAllByRole('button', { name: 'Открыть' })).toHaveLength(101)
  expect(backend.mock.calls.map(([config]) => config.params.offset)).toEqual([0, 100, 0, 100])
})

it('удаляет выбранный анализ через существующий DELETE', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const backend = mockHistory(() => [record(1)])
    openHistory()
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }))
    await screen.findByText('История пуста')
    expect(backend.mock.calls.map(([config]) => [config.method, config.url])).toEqual([
      ['get', '/analyses'], ['delete', '/analyses/analysis-1'],
    ])
  } finally {
    confirm.mockRestore()
  }
})
