// Shared API client
import axios from 'axios'

const api = axios.create({
  baseURL: '/api',
  timeout: 60000,
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('domainadmin-portal-token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export default api

// Helpers
export const fetchComputers = (onlineOnly = false) =>
  api.get('/computers', { params: { online_only: onlineOnly } }).then(r => r.data)

export const fetchSoftwareStats = () =>
  api.get('/software/stats').then(r => r.data)

export const fetchSoftware = (params) =>
  api.get('/software', { params }).then(r => r.data)

export const fetchSoftwareByComputer = (name) =>
  api.get(`/software/by-computer/${encodeURIComponent(name)}`).then(r => r.data)

export const fetchSoftwareSpread = (name) =>
  api.get(`/software/spread/${encodeURIComponent(name)}`).then(r => r.data)

export const fetchScans = () =>
  api.get('/scans').then(r => r.data)

export const triggerComputerScan = () =>
  api.post('/computers/scan').then(r => r.data)

export const pingComputers = () =>
  api.post('/computers/ping').then(r => r.data)

export const triggerSoftwareScan = (computers, wait = false) =>
  api.post('/software/scan', computers, { params: { wait } }).then(r => r.data)

export const updateComputerCategory = (name, category) =>
  api.patch(`/computers/${encodeURIComponent(name)}/category`, { category }).then(r => r.data)
