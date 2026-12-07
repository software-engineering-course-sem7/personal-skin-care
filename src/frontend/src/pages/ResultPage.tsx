import { AppPageShell } from '@/shared/layout/AppPageShell'
import { PageCenter, PageSection } from '@/shared/layout/PageContent'
import {
  analysisApi,
  getApiError,
  getLastAnalysisId,
  statusBadgeVariant,
  statusLabel,
  type AnalysisView,
} from '@/shared/api'
import Badge from '@/shared/ui/Badge'
import Button from '@/shared/ui/Button'
import Card from '@/shared/ui/Card'
import EmptyState from '@/shared/ui/EmptyState'
import Spinner from '@/shared/ui/Spinner'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

const POLL_INTERVAL_MS = 2500
const RESULT_WAIT_LIMIT_MS = 120_000

function ResultPageContent({ analysisId }: { analysisId: string }) {
  const navigate = useNavigate()
  const [result, setResult] = useState<AnalysisView | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const deadline = Date.now() + RESULT_WAIT_LIMIT_MS
    let pollTimer: ReturnType<typeof setTimeout>

    const stopWaiting = () => {
      controller.abort()
      clearTimeout(pollTimer)
      clearTimeout(deadlineTimer)
    }

    const timeOut = () => {
      stopWaiting()
      setTimedOut(true)
      setIsLoading(false)
    }
    const deadlineTimer = setTimeout(timeOut, RESULT_WAIT_LIMIT_MS)

    const poll = async () => {
      if (Date.now() >= deadline) {
        timeOut()
        return
      }
      try {
        const data = await analysisApi.getDetailView(analysisId, signal)
        if (signal.aborted) return
        if (Date.now() >= deadline) {
          timeOut()
        } else if (data.status === 'processing') {
          pollTimer = setTimeout(() => void poll(), POLL_INTERVAL_MS)
        } else {
          stopWaiting()
          setResult(data)
          setIsLoading(false)
        }
      } catch (err) {
        if (signal.aborted) return
        stopWaiting()
        setError(getApiError(err).message)
        setIsLoading(false)
      }
    }

    // При проверочном цикле StrictMode эффект очищается до первого запроса.
    queueMicrotask(() => {
      if (!signal.aborted) void poll()
    })

    return stopWaiting
  }, [analysisId])

  if (isLoading) {
    return (
      <AppPageShell showProfile>
        <PageCenter className="min-h-[50vh] items-center justify-center gap-4">
          <Spinner size="lg" />
          <p className="text-center text-text-secondary">Загрузка результата…</p>
        </PageCenter>
      </AppPageShell>
    )
  }

  if (error || timedOut) {
    return (
      <AppPageShell showProfile>
        <PageCenter className="min-h-[50vh] justify-center">
          <EmptyState
            className="max-w-lg border-0 bg-transparent"
            title={timedOut
              ? 'Анализ занимает больше времени, чем обычно. Проверьте результат позже в истории'
              : 'Не удалось загрузить результат'}
            description={error ?? undefined}
            actionLabel="К истории"
            onAction={() => navigate('/history')}
          />
        </PageCenter>
      </AppPageShell>
    )
  }

  if (!result) {
    return null
  }

  return (
    <AppPageShell showProfile>
      <PageCenter className="max-w-3xl gap-8">
        <PageSection className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl font-bold text-text-main md:text-3xl">Результат анализа</h1>
          <Badge variant={statusBadgeVariant(result.status)} size="md">
            {statusLabel(result.status)}
          </Badge>
        </PageSection>

        {result.status === 'failed' ? (
          <PageSection>
            <Card variant="soft" className="!rounded-2xl !p-6 shadow-none">
              <p className="text-base leading-relaxed text-error">{result.description}</p>
            </Card>
          </PageSection>
        ) : null}

        {result.status === 'completed' ? (
          <PageSection className="grid gap-5">
            <Card variant="soft" className="!rounded-2xl !p-6 shadow-none">
              <p className="text-sm font-medium text-text-secondary">Тип кожи</p>
              <p className="mt-2 text-lg font-semibold text-text-main">{result.skinType}</p>
            </Card>

            <Card variant="soft" className="!rounded-2xl !p-6 shadow-none">
              <p className="text-sm font-medium text-text-secondary">Описание</p>
              <p className="mt-2 text-base leading-relaxed text-text-main">{result.description}</p>
            </Card>

            {result.recommendations.length > 0 ? (
              <Card variant="soft" className="!rounded-2xl !p-6 shadow-none">
                <p className="text-sm font-medium text-text-secondary">Рекомендации</p>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-base leading-relaxed text-text-main">
                  {result.recommendations.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Card>
            ) : null}

            {result.ingredients.length > 0 ? (
              <Card variant="soft" className="!rounded-2xl !p-6 shadow-none">
                <p className="text-sm font-medium text-text-secondary">Ингредиенты</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {result.ingredients.map((item) => (
                    <Badge key={item} variant="neutral" size="md" className="rounded-full">
                      {item}
                    </Badge>
                  ))}
                </div>
              </Card>
            ) : null}

            <Card variant="outline" className="!rounded-2xl !p-5 shadow-none">
              <p className="text-sm text-text-secondary">
                Дата анализа:{' '}
                <span className="font-medium text-text-main">{result.date}</span>
              </p>
            </Card>
          </PageSection>
        ) : null}

        <PageSection className="flex justify-center pt-2">
          <Button
            type="button"
            variant="primary"
            className="rounded-full px-8 py-3 shadow-none"
            onClick={() => navigate('/history')}
          >
            История запросов
          </Button>
        </PageSection>
      </PageCenter>
    </AppPageShell>
  )
}

export default function ResultPage() {
  const navigate = useNavigate()
  const { id: routeId } = useParams<{ id?: string }>()
  const analysisId = routeId ?? getLastAnalysisId()

  if (!analysisId) {
    return (
      <AppPageShell showProfile>
        <PageCenter className="min-h-[50vh] justify-center">
          <EmptyState
            className="max-w-lg border-0 bg-transparent"
            title="Результат анализа не найден"
            description="Загрузите фото, чтобы получить анализ кожи."
            actionLabel="Прикрепить фото"
            onAction={() => navigate('/upload')}
          />
        </PageCenter>
      </AppPageShell>
    )
  }

  return <ResultPageContent key={analysisId} analysisId={analysisId} />
}
