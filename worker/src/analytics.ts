export const events = ['page_view', 'case_ai', 'case_cc', 'case_automation', 'case_api', 'linkedin_click', 'email_click', 'cv_click', 'chat_question', 'chat_error'] as const
export const sources = ['direct', 'internal', 'linkedin', 'google', 'search_other', 'other', 'none'] as const
export function validEvent(data: Record<string, unknown>) {
  return Object.keys(data).every(key => ['event', 'source'].includes(key)) &&
    events.includes(data.event as typeof events[number]) && sources.includes(data.source as typeof sources[number]) &&
    (data.event === 'page_view' ? data.source !== 'none' : data.source === 'none')
}
export type DailyAnalytics = { day: string; total: number; minute: number; minuteCount: number; events: Record<string, number>; sources: Record<string, number> }
