import {
  mockCurrentResult,
  mockHistoryAnalyses,
} from '@/mocks/analyses'
import type { AnalysisView } from './analysisView'
import { api } from './client'
import { USE_MOCK_ANALYSIS } from './config'
import {
  analysisDetailToView,
  analysisListItemToView,
} from './mappers'
import type { AnalysisDetail, AnalysisListItem, CreateAnalysisResponse } from './types'

const LAST_ANALYSIS_ID_KEY = 'last_analysis_id'
const HISTORY_PAGE_SIZE = 100

export function setLastAnalysisId(id: string): void {
  sessionStorage.setItem(LAST_ANALYSIS_ID_KEY, id)
}

export function getLastAnalysisId(): string | null {
  return sessionStorage.getItem(LAST_ANALYSIS_ID_KEY)
}

export function clearLastAnalysisId(): void {
  sessionStorage.removeItem(LAST_ANALYSIS_ID_KEY)
}

export const analysisApi = {
  /** POST /analyses — загрузка фото (поле form-data: photo). */
  async uploadPhoto(file: File): Promise<CreateAnalysisResponse> {
    if (USE_MOCK_ANALYSIS) {
      await new Promise((resolve) => setTimeout(resolve, 400))
      const mock: CreateAnalysisResponse = {
        id: mockCurrentResult.id,
        photo_id: 'mock-photo-id',
        file_url: '',
        status: 'completed',
        uploaded_at: new Date().toISOString(),
      }
      setLastAnalysisId(mock.id)
      return mock
    }

    const formData = new FormData()
    formData.append('photo', file)
    const response = await api.post<CreateAnalysisResponse>('/analyses', formData)
    setLastAnalysisId(response.data.id)
    return response.data
  },

  /** GET /analyses — список анализов. */
  async getHistory(offset = 0, limit = 10, signal?: AbortSignal): Promise<AnalysisListItem[]> {
    const response = await api.get<AnalysisListItem[]>('/analyses', {
      params: { offset, limit },
      signal,
    })
    return response.data
  },

  /** GET /analyses/:id — детальный результат. */
  async getDetail(id: string, recsLimit = 10, ingsLimit = 10, signal?: AbortSignal): Promise<AnalysisDetail> {
    const response = await api.get<AnalysisDetail>(`/analyses/${id}`, {
      params: { recs_limit: recsLimit, ings_limit: ingsLimit },
      signal,
    })
    return response.data
  },

  /** DELETE /analyses/:id */
  async deleteAnalysis(id: string): Promise<void> {
    await api.delete(`/analyses/${id}`)
  },

  /** UI-view истории. Mock или GET /analyses + mapper. */
  async getHistoryView(signal?: AbortSignal): Promise<AnalysisView[]> {
    if (USE_MOCK_ANALYSIS) {
      return mockHistoryAnalyses
    }

    const history = new Map<string, AnalysisView>()
    for (let offset = 0; ; offset += HISTORY_PAGE_SIZE) {
      const items = await this.getHistory(offset, HISTORY_PAGE_SIZE, signal)
      const previousSize = history.size
      for (const item of items) {
        if (!history.has(item.id)) history.set(item.id, analysisListItemToView(item))
      }
      if (items.length < HISTORY_PAGE_SIZE) return [...history.values()]
      if (history.size === previousSize) {
        throw new Error('Сервер повторно вернул уже загруженные анализы')
      }
    }
  },

  /** UI-view результата. Mock или GET /analyses/:id + mapper. */
  async getDetailView(id?: string, signal?: AbortSignal): Promise<AnalysisView> {
    if (USE_MOCK_ANALYSIS) {
      const resolvedId = id ?? getLastAnalysisId()
      if (resolvedId) {
        const found = mockHistoryAnalyses.find((item) => item.id === resolvedId)
        if (found) return found
      }
      return mockCurrentResult
    }

    const resolvedId = id ?? getLastAnalysisId()
    if (!resolvedId) {
      throw new Error('NO_ANALYSIS_ID')
    }

    const detail = await this.getDetail(resolvedId, 10, 10, signal)
    return analysisDetailToView(detail)
  },

  /** Удаление анализа (mock noop или DELETE /analyses/:id). */
  async deleteAnalysisView(id: string): Promise<void> {
    if (USE_MOCK_ANALYSIS) {
      return
    }
    await this.deleteAnalysis(id)
  },
}
