import axios from 'axios'

const api = axios.create({ baseURL: '/api/ops', timeout: 120000 })

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('domainadmin-portal-token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export const fetchAllHealth = () =>
  api.get('/health').then(r => r.data)

export const fetchComputerHealth = (name) =>
  api.get(`/health/${encodeURIComponent(name)}`).then(r => r.data)

export const scanHealth = (computers) =>
  api.post('/health/scan', { computers }).then(r => r.data)

export const runRemoteAction = (computers, action) =>
  api.post('/action', { computers, action }).then(r => r.data)

export const fetchAllSecurity = () =>
  api.get('/security').then(r => r.data)

export const scanSecurity = (computers) =>
  api.post('/security/scan', { computers }).then(r => r.data)

export const uninstallSoftware = (body) =>
  api.post('/software/uninstall', body).then(r => r.data)

export const fetchBlacklist = () =>
  api.get('/blacklist').then(r => r.data)

export const addBlacklist = (body) =>
  api.post('/blacklist', body).then(r => r.data)

export const deleteBlacklist = (id) =>
  api.delete(`/blacklist/${id}`).then(r => r.data)

export const fetchComplianceViolations = () =>
  api.get('/compliance/violations').then(r => r.data)

export const fetchSchedule = () =>
  api.get('/schedule').then(r => r.data)

export const saveSchedule = (body) =>
  api.put('/schedule', body).then(r => r.data)

export const fetchAuditLog = (limit = 50) =>
  api.get('/audit', { params: { limit } }).then(r => r.data)

// Windows Update
export const fetchWUMethod = () =>
  api.get('/wu-method').then(r => r.data)

export const saveWUMethod = (method) =>
  api.put('/wu-method', { method }).then(r => r.data)

export const checkWindowsUpdates = (computers) =>
  api.post('/wu-check', { computers }).then(r => r.data)

export const installWindowsUpdates = (computers, kb_filter = '') =>
  api.post('/wu-install', { computers, kb_filter }).then(r => r.data)

export const fetchWUStatus = () =>
  api.get('/wu-status').then(r => r.data)
