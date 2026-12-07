import axios, { CanceledError, type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { API_BASE_URL } from './config'
import { isMockAccessToken, isMockRefreshToken } from './constants'
import {
  clearAuthTokens, getAccessToken, getRefreshToken, getSessionGeneration, saveAuthTokens,
} from './authStorage'
import type { AuthResponse, ErrorResponse } from './types'

type RetryConfig = InternalAxiosRequestConfig & { _retry?: boolean; sessionGeneration?: number }

const authPaths = new Set(['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'])

export const api = axios.create({
  baseURL: API_BASE_URL,
})

let pendingRefresh: { generation: number; promise: Promise<void> } | undefined

function refreshSession(generation: number): Promise<void> {
  if (pendingRefresh?.generation === generation) return pendingRefresh.promise

  const refreshToken = getRefreshToken()
  const promise = (async () => {
    if (!refreshToken) throw new Error('Missing refresh token')
    const response = await api.post<AuthResponse>('/auth/refresh', { refresh_token: refreshToken })
    if (generation === getSessionGeneration() && refreshToken === getRefreshToken()) {
      saveAuthTokens(response.data)
    }
  })().catch((error: unknown) => {
    if (generation === getSessionGeneration() && refreshToken === getRefreshToken()) {
      clearAuthTokens()
      window.location.href = '/login'
    }
    throw error
  }).finally(() => {
    if (pendingRefresh?.promise === promise) pendingRefresh = undefined
  })

  pendingRefresh = { generation, promise }
  return promise
}

api.interceptors.request.use((config: RetryConfig) => {
  const generation = getSessionGeneration()
  if (config.sessionGeneration !== undefined && config.sessionGeneration !== generation) {
    throw new CanceledError()
  }
  config.sessionGeneration = generation
  if (config.url === '/auth/logout') return config

  const token = getAccessToken()
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ErrorResponse>) => {
    const request = error.config as RetryConfig | undefined
    if (
      !request ||
      error.response?.status !== 401 ||
      request._retry ||
      request.signal?.aborted ||
      request.sessionGeneration !== getSessionGeneration() ||
      authPaths.has(request.url ?? '') ||
      isMockAccessToken(getAccessToken()) ||
      isMockRefreshToken(getRefreshToken())
    ) {
      throw error
    }

    if (
      request.method === 'patch' &&
      request.url === '/users/me/password' &&
      error.response.data?.code === 'INVALID_CREDENTIALS'
    ) {
      throw error
    }

    request._retry = true
    const generation = request.sessionGeneration
    const token = getAccessToken()
    if (!token || request.headers.Authorization === `Bearer ${token}`) {
      await refreshSession(generation)
    }

    if (generation !== getSessionGeneration() || request.signal?.aborted) throw error
    return api(request)
  },
)
