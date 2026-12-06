import axios from 'axios'

const api = axios.create({ baseURL: '/api/ad-users', timeout: 120000 })

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('domainadmin-portal-token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export const fetchADUsers = () =>
  api.get('').then(r => r.data)

export const syncADUsers = () =>
  api.post('/sync').then(r => r.data)

export const fetchADPreflight = () =>
  api.get('/preflight').then(r => r.data)

export const createADUser = (body) =>
  api.post('', body).then(r => r.data)

export const updateADUser = (sam, body) =>
  api.put(`/${encodeURIComponent(sam)}`, body).then(r => r.data)

export const runADUserAction = (sam, body) =>
  api.post(`/${encodeURIComponent(sam)}/action`, body).then(r => r.data)

export const runADLifecycleNow = () =>
  api.post('/lifecycle/run').then(r => r.data)

export const fetchLifecycleConfig = () =>
  api.get('/lifecycle/config').then(r => r.data)

export const saveLifecycleConfig = (body) =>
  api.put('/lifecycle/config', body).then(r => r.data)

export const fetchADTemplates = () =>
  api.get('/templates').then(r => r.data)

export const createADTemplate = (body) =>
  api.post('/templates', body).then(r => r.data)

export const deleteADTemplate = (id) =>
  api.delete(`/templates/${id}`).then(r => r.data)
