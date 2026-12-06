// Winget API helpers – legg til i api.js
// (importeres direkte fra Winget-komponentene)
import axios from 'axios'

const api = axios.create({ baseURL: '/api', timeout: 120000 })

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('domainadmin-portal-token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export const wingetSearch = (q, max = 40) =>
  api.get('/winget/search', { params: { q, max } }).then(r => r.data)

export const wingetDeploy = (body) =>
  api.post('/winget/deploy', body).then(r => r.data)

export const wingetUpgrade = (body) =>
  api.post('/winget/upgrade', body).then(r => r.data)

export const wingetCheckUpdates = (computers) =>
  api.post('/winget/check-updates', { computers }).then(r => r.data)

export const wingetGetUpgradable = (computer = null) =>
  api.get('/winget/upgradable', { params: computer ? { computer } : {} }).then(r => r.data)

export const wingetUpgradableStats = () =>
  api.get('/winget/upgradable/stats').then(r => r.data)

export const wingetJobs = (limit = 30) =>
  api.get('/winget/jobs', { params: { limit } }).then(r => r.data)

export const wingetJob = (id) =>
  api.get(`/winget/jobs/${id}`).then(r => r.data)

export default api
