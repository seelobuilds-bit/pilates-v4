export function buildSocialAccountScope(params: { studioId: string; teacherId?: string | null }) {
  if (params.teacherId) {
    return {
      teacherId: params.teacherId,
    }
  }

  return {
    studioId: params.studioId,
    teacherId: null,
  }
}

export function buildSocialTrackingScope(params: { studioId: string; teacherId?: string | null }) {
  if (params.teacherId) {
    return {
      teacherId: params.teacherId,
    }
  }

  return {
    studioId: params.studioId,
    teacherId: null,
  }
}

export function buildSocialFlowScope(params: {
  studioId: string
  teacherId?: string | null
  flowId?: string
}) {
  return {
    ...(params.flowId ? { id: params.flowId } : {}),
    account: buildSocialAccountScope({
      studioId: params.studioId,
      teacherId: params.teacherId,
    }),
  }
}
