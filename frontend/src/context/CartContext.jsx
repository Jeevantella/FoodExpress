import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useAuth } from './AuthContext';
import { useLocationContext } from './LocationContext';

const CartContext = createContext();

export function CartProvider({ children }) {
  const { customerToken } = useAuth();
  const { selectedLocation } = useLocationContext();
  const [cart, setCart] = useState({ items: [], restaurant: null, quote: null, selectedAddress: null });
  const [loading, setLoading] = useState(false);
  const [switchPrompt, setSwitchPrompt] = useState(null);

  const fetchCart = useCallback(
    async (addressId = null) => {
      if (!customerToken) {
        setCart({ items: [], restaurant: null, quote: null, selectedAddress: null });
        return;
      }
      setLoading(true);
      try {
        const params = new URLSearchParams();
        const effAddrId = addressId ?? selectedLocation?.id;
        if (effAddrId) params.set('addressId', effAddrId);
        if (selectedLocation?.latitude != null && selectedLocation?.longitude != null) {
          params.set('lat', selectedLocation.latitude);
          params.set('lng', selectedLocation.longitude);
        }
        const qs = params.toString() ? `?${params.toString()}` : '';
        const data = await apiRequest(`/customer/cart${qs}`, { scope: 'customer' });
        setCart(data);
      } catch {
        // ignore if unauthenticated
      } finally {
        setLoading(false);
      }
    },
    [customerToken, selectedLocation]
  );

  useEffect(() => {
    fetchCart();
  }, [fetchCart]);

  const addItem = async (foodItemId, quantity = 1, replaceCart = false) => {
    if (!customerToken) {
      const err = new Error('Please sign in as a customer to add items to your cart.');
      err.requiresLogin = true;
      throw err;
    }
    try {
      const data = await apiRequest('/customer/cart/items', {
        method: 'POST',
        scope: 'customer',
        body: { foodItemId, quantity, replaceCart },
      });
      setCart(data);
      setSwitchPrompt(null);
      await fetchCart();
      return data;
    } catch (err) {
      if (err.data?.requiresCartSwitch) {
        setSwitchPrompt({
          foodItemId,
          quantity,
          message: err.message,
          newRestaurantName: err.data.newRestaurantName,
        });
      }
      throw err;
    }
  };

  const updateQuantity = async (foodItemId, quantity) => {
    const data = await apiRequest(`/customer/cart/items/${foodItemId}`, {
      method: 'PUT',
      scope: 'customer',
      body: { quantity },
    });
    setCart(data);
    await fetchCart();
    return data;
  };

  const removeItem = async (foodItemId) => {
    const data = await apiRequest(`/customer/cart/items/${foodItemId}`, {
      method: 'DELETE',
      scope: 'customer',
    });
    setCart(data);
    await fetchCart();
    return data;
  };

  const clearCart = async () => {
    const data = await apiRequest('/customer/cart', { method: 'DELETE', scope: 'customer' });
    setCart(data);
    return data;
  };

  const itemCount = (cart.items || []).reduce((sum, i) => sum + i.quantity, 0);

  return (
    <CartContext.Provider
      value={{
        cart,
        itemCount,
        loading,
        fetchCart,
        addItem,
        updateQuantity,
        removeItem,
        clearCart,
        switchPrompt,
        cancelSwitchPrompt: () => setSwitchPrompt(null),
        confirmSwitchCart: () =>
          switchPrompt ? addItem(switchPrompt.foodItemId, switchPrompt.quantity, true) : null,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  return useContext(CartContext);
}
