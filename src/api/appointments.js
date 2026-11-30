import { get, post, put, patch, del, upload } from './http'

export const getAppointments  = (params = {}) => {
  const qs = new URLSearchParams(params).toString()
  return get(`/appointments${qs ? `?${qs}` : ''}`)
}
export const createAppointment = (data)     => post('/appointments', data)
export const updateAppointment = (id, data) => put(`/appointments/${id}`, data)
export const deleteAppointment = (id)       => del(`/appointments/${id}`)

/* Bon d'intervention d'un rendez-vous « autre » : lignes libres (qté + libellé). */
export const getAppointmentBon       = (id)       => get(`/appointments/${id}/bon`)
export const saveAppointmentBon      = (id, data) => patch(`/appointments/${id}/bon`, data)
export const uploadAppointmentBonPdf = (id, blob) => {
  const form = new FormData()
  form.append('file', blob, 'bon.pdf')
  return upload(`/appointments/${id}/bon-pdf`, form)
}
