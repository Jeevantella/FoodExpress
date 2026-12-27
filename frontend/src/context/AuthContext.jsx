import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../services/api';

const AuthContext = createContext();

function readStoredUser(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [customerToken, setCustomerToken] = useState(() => localStorage.getItem('fx_customer_token'));
  const [customerUser, setCustomerUser] = useState(() => readStoredUser('fx_customer_user'));
  const [adminToken, setAdminToken] = useState(() => localStorage.getItem('fx_admin_token'));
  const [adminUser, setAdminUser] = useState(() => readStoredUser('fx_admin_user'));
  const [hubToken, setHubToken] = useState(() => localStorage.getItem('fx_hub_token'));
  const [hubUser, setHubUser] = useState(() => readStoredUser('fx_hub_user'));
  const [loading, setLoading] = useState(true);

  const setCustomerSession = useCallback((token, user) => {
    localStorage.setItem('fx_customer_token', token);
    localStorage.setItem('fx_customer_user', JSON.stringify(user));
    setCustomerToken(token);
    setCustomerUser(user);
  }, []);

  const clearCustomerSession = useCallback(() => {
    localStorage.removeItem('fx_customer_token');
    localStorage.removeItem('fx_customer_user');
    setCustomerToken(null);
    setCustomerUser(null);
  }, []);

  const setAdminSession = useCallback((token, user) => {
    localStorage.setItem('fx_admin_token', token);
    localStorage.setItem('fx_admin_user', JSON.stringify(user));
    setAdminToken(token);
    setAdminUser(user);
  }, []);

  const clearAdminSession = useCallback(() => {
    localStorage.removeItem('fx_admin_token');
    localStorage.removeItem('fx_admin_user');
    setAdminToken(null);
    setAdminUser(null);
  }, []);

  const setHubSession = useCallback((token, user) => {
    localStorage.setItem('fx_hub_token', token);
    localStorage.setItem('fx_hub_user', JSON.stringify(user));
    setHubToken(token);
    setHubUser(user);
  }, []);

  const clearHubSession = useCallback(() => {
    localStorage.removeItem('fx_hub_token');
    localStorage.removeItem('fx_hub_user');
    setHubToken(null);
    setHubUser(null);
  }, []);

  useEffect(() => {
    async function verifyStored() {
      setLoading(true);
      if (customerToken) {
        try {
          const data = await apiRequest('/auth/me', { scope: 'customer' });
          if (data.user?.role === 'customer') {
            setCustomerUser(data.user);
            localStorage.setItem('fx_customer_user', JSON.stringify(data.user));
          } else {
            clearCustomerSession();
          }
        } catch {
          clearCustomerSession();
        }
      }
      if (adminToken) {
        try {
          const data = await apiRequest('/auth/me', { scope: 'admin' });
          if (data.user?.role === 'admin') {
            setAdminUser(data.user);
            localStorage.setItem('fx_admin_user', JSON.stringify(data.user));
          } else {
            clearAdminSession();
          }
        } catch {
          clearAdminSession();
        }
      }
      if (hubToken) {
        try {
          const data = await apiRequest('/auth/me', { scope: 'hub' });
          if (data.user?.role === 'hub_manager') {
            setHubUser(data.user);
            localStorage.setItem('fx_hub_user', JSON.stringify(data.user));
          } else {
            clearHubSession();
          }
        } catch {
          clearHubSession();
        }
      }
      setLoading(false);
    }
    verifyStored();
  }, [customerToken, adminToken, hubToken, clearCustomerSession, clearAdminSession, clearHubSession]);

  const logoutCustomer = useCallback(async () => {
    try {
      if (customerToken) await apiRequest('/auth/logout', { method: 'POST', scope: 'customer' });
    } catch {
      // ignore network/expired error
    }
    clearCustomerSession();
  }, [customerToken, clearCustomerSession]);

  const logoutAdmin = useCallback(async () => {
    try {
      if (adminToken) await apiRequest('/auth/logout', { method: 'POST', scope: 'admin' });
    } catch {
      // ignore
    }
    clearAdminSession();
  }, [adminToken, clearAdminSession]);

  const logoutHub = useCallback(async () => {
    try {
      if (hubToken) await apiRequest('/auth/logout', { method: 'POST', scope: 'hub' });
    } catch {
      // ignore
    }
    clearHubSession();
  }, [hubToken, clearHubSession]);

  return (
    <AuthContext.Provider
      value={{
        loading,
        customerToken,
        customerUser,
        setCustomerSession,
        logoutCustomer,
        updateCustomerUser: (u) => {
          setCustomerUser(u);
          localStorage.setItem('fx_customer_user', JSON.stringify(u));
        },
        adminToken,
        adminUser,
        setAdminSession,
        logoutAdmin,
        hubToken,
        hubUser,
        setHubSession,
        logoutHub,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
