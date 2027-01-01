/**
 * Frontend Communication Logger
 * Captures all WebSocket messages sent FROM and TO the backend
 * 
 * This script should be loaded EARLY in the HTML (before other scripts)
 * to intercept WebSocket creation and message events.
 */

(function () {
  'use strict';
  
  // Configuration
  const COMM_LOG_ENABLED = localStorage.getItem('comm_log_enabled') === '1';
  const COMM_LOG_ENDPOINT = '/api/log/frontend-message';
  
  if (!COMM_LOG_ENABLED) {
    console.debug('[COMM_LOG] Frontend logging disabled');
    return;
  }
  
  console.log('[COMM_LOG] Frontend communication logging enabled');
  
  // ── Client ID (sessionStorage to track across page reloads within session) ──
  let clientId = sessionStorage.getItem('client_id');
  if (!clientId) {
    clientId = 'client_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    sessionStorage.setItem('client_id', clientId);
  }
  
  // ── Helper: Send log to backend ──
  function sendLogToBackend(direction, messageType, payload) {
    const logEntry = {
      direction: direction,
      message_type: messageType,
      client_id: clientId,
      payload: payload,
      timestamp: new Date().toISOString(),
    };
    
    // Use sendBeacon for fire-and-forget to avoid blocking
    try {
      const blob = new Blob([JSON.stringify(logEntry)], { type: 'application/json' });
      navigator.sendBeacon(COMM_LOG_ENDPOINT, blob);
    } catch (err) {
      console.debug('[COMM_LOG] Failed to send log:', err);
    }
  }
  
  // ── Intercept WebSocket creation ──
  const OriginalWebSocket = window.WebSocket;
  
  window.WebSocket = function(url, protocols) {
    console.log('[COMM_LOG] WebSocket creating:', url);
    
    const ws = new OriginalWebSocket(url, protocols);
    const originalSend = ws.send.bind(ws);
    
    // ── Intercept send() ──
    ws.send = function(data) {
      try {
        // Parse if JSON
        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch {
          parsed = { raw: data };
        }
        
        sendLogToBackend(
          'frontend->backend',
          parsed.type || 'unknown',
          parsed
        );
        
        console.debug('[COMM_LOG] FE→BE:', parsed.type || 'unknown', parsed);
      } catch (err) {
        console.debug('[COMM_LOG] Error logging send():', err);
      }
      
      return originalSend(data);
    };
    
    // ── Intercept onmessage ──
    const originalOnmessage = ws.onmessage;
    
    Object.defineProperty(ws, 'onmessage', {
      set: function(handler) {
        const wrappedHandler = function(event) {
          try {
            let parsed;
            try {
              parsed = JSON.parse(event.data);
            } catch {
              parsed = { raw: event.data };
            }
            
            sendLogToBackend(
              'backend->frontend',
              parsed.type || 'unknown',
              parsed
            );
            
            console.debug('[COMM_LOG] BE→FE:', parsed.type || 'unknown', parsed);
          } catch (err) {
            console.debug('[COMM_LOG] Error logging message:', err);
          }
          
          // Call original handler if exists
          if (handler) {
            return handler.call(this, event);
          }
        };
        
        OriginalWebSocket.prototype.addEventListener.call(this, 'message', wrappedHandler);
      },
      get: function() {
        return originalOnmessage;
      },
    });
    
    return ws;
  };
  
  // Preserve WebSocket properties
  window.WebSocket.prototype = OriginalWebSocket.prototype;
  window.WebSocket.CONNECTING = OriginalWebSocket.CONNECTING;
  window.WebSocket.OPEN = OriginalWebSocket.OPEN;
  window.WebSocket.CLOSING = OriginalWebSocket.CLOSING;
  window.WebSocket.CLOSED = OriginalWebSocket.CLOSED;
  
  console.log('[COMM_LOG] WebSocket interceptor installed');
})();
