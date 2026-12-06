import axios from 'axios'

const TOKEN_KEY = 'domainadmin-portal-token'
const USER_KEY  = 'domainadmin-portal-user'

const api = axios.create({ baseURL: '/api/portal', timeout: 120000 })

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

export function getSavedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function saveSession(data) {
  localStorage.setItem(TOKEN_KEY, data.token)
  localStorage.setItem(USER_KEY, JSON.stringify({
    username: data.username,
    display_name: data.display_name,
    role: data.role,
    computer_name: data.computer_name,
  }))
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
}

export const portalLogin = (body) =>
  api.post('/login', body).then(r => { saveSession(r.data); return r.data })

export const portalLogout = () =>
  api.post('/logout').finally(() => clearSession())

export const portalMe = () =>
  api.get('/me').then(r => r.data)

export const portalSetComputer = (computerName) =>
  api.post('/session/computer', null, { params: { computer_name: computerName } }).then(r => {
    const u = getSavedUser()
    if (u) {
      u.computer_name = r.data.computer_name
      localStorage.setItem(USER_KEY, JSON.stringify(u))
    }
    return r.data
  })

export const fetchCatalog = (includeDisabled = false) =>
  api.get('/catalog', { params: { include_disabled: includeDisabled } }).then(r => r.data)

export const addToCatalog = (body) =>
  api.post('/catalog', body).then(r => r.data)

export const updateCatalogItem = (id, body) =>
  api.patch(`/catalog/${id}`, body).then(r => r.data)

export const deleteCatalogItem = (id) =>
  api.delete(`/catalog/${id}`).then(r => r.data)

export const fetchMyComputerStatus = (computerName) =>
  api.get(`/my-computer/${encodeURIComponent(computerName)}`).then(r => r.data)

export const portalInstall = (body) =>
  api.post('/install', body).then(r => r.data)

export const fetchPortalJobs = (computerName) =>
  api.get(`/jobs/${encodeURIComponent(computerName)}`).then(r => r.data)

export const fetchPortalUsers = () =>
  api.get('/users').then(r => r.data)

export const createPortalUser = (body) =>
  api.post('/users', body).then(r => r.data)

export const deletePortalUser = (username) =>
  api.delete(`/users/${encodeURIComponent(username)}`).then(r => r.data)

export const fetchADConfig = () =>
  api.get('/ad-config').then(r => r.data)

export const saveADConfig = (body) =>
  api.put('/ad-config', body).then(r => r.data)

export const testADLogin = (body) =>
  api.post('/ad-test', body).then(r => r.data)
