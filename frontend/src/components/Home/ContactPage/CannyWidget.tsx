import React, { useEffect, useRef } from 'react';

interface CannyWidgetProps {
  boardToken: string;
  basePath?: string | null;
  theme?: 'light' | 'dark';
  ssoToken?: string;
}

declare global {
  interface Window {
    Canny?: (action: string, options: {
      boardToken: string;
      basePath?: string | null;
      theme?: 'light' | 'dark';
      ssoToken?: string;
      onLoadCallback?: () => void;
    }) => void;
  }
}

export const CannyWidget: React.FC<CannyWidgetProps> = ({
  boardToken,
  basePath = null, // Set to null per Canny docs if not using URL syncing
  theme = 'light',
  ssoToken
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetInitialized = useRef(false);
  const isInitializing = useRef(false);
  const lastPropsRef = useRef<{ boardToken: string; basePath: string | null; theme: 'light' | 'dark'; ssoToken?: string } | null>(null);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);
  const effectRunIdRef = useRef(0);

  useEffect(() => {
    cancelledRef.current = false;
    const runId = ++effectRunIdRef.current;

    // Check if props actually changed
    const currentProps = { boardToken, basePath, theme, ssoToken };
    const propsChanged = !lastPropsRef.current || 
      lastPropsRef.current.boardToken !== currentProps.boardToken ||
      lastPropsRef.current.basePath !== currentProps.basePath ||
      lastPropsRef.current.theme !== currentProps.theme ||
      lastPropsRef.current.ssoToken !== currentProps.ssoToken;
    
    if (!propsChanged && widgetInitialized.current) {
      return; // Skip re-initialization if props haven't changed
    }
    
    lastPropsRef.current = currentProps;
    
    // Load Canny SDK using the exact method from Canny documentation
    // This IIFE sets up a queue system to handle calls before SDK loads
    const loadCannySDK = (): void => {
      if (window.Canny && typeof window.Canny === 'function') {
        return;
      }

      // Use the exact IIFE from Canny documentation
      (function(w: Window, d: Document, i: string, s: string) {
        function l() {
          if (!d.getElementById(i)) {
            const f = d.getElementsByTagName(s)[0];
            const e = d.createElement('script') as HTMLScriptElement;
            e.type = "text/javascript";
            e.async = true;
            e.src = "https://sdk.canny.io/sdk.js";
            f.parentNode?.insertBefore(e, f);
          }
        }
        if (typeof w.Canny !== "function") {
          const c = function(...args: any[]) {
            (c as any).q = (c as any).q || [];
            (c as any).q.push(args);
          };
          (c as any).q = [];
          (w as any).Canny = c;
          if (d.readyState === "complete") {
            l();
          } else if ((w as any).attachEvent) {
            (w as any).attachEvent("onload", l);
          } else {
            w.addEventListener("load", l, false);
          }
        }
      })(window, document, "canny-jssdk", "script");
    };

    // Initialize widget; runId ensures only the latest effect run calls Canny('render')
    const initWidget = async (runId: number) => {
      if (cancelledRef.current) return;
      if (effectRunIdRef.current !== runId) {
        isInitializing.current = false;
        return;
      }

      isInitializing.current = true;

      // Wait for container to be mounted
      if (!containerRef.current) {
        isInitializing.current = false;
        if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = setTimeout(() => initWidget(runId), 100);
        return;
      }

      try {
        // Load SDK (this sets up the queue system if SDK isn't loaded yet)
        loadCannySDK();
        
        // The IIFE sets up a queue, so Canny should exist even if SDK is still loading
        if (!window.Canny) {
          console.error('Canny SDK not available');
          isInitializing.current = false;
          return;
        }

        // Clean up any existing iframe before rendering (prevents "already exists" error)
        const allExistingIframes = document.querySelectorAll('#canny-iframe');
        if (allExistingIframes.length > 0) {
          allExistingIframes.forEach(iframe => iframe.remove());
        }
        
        if (containerRef.current) {
          containerRef.current.innerHTML = '';
        }
        
        // Small delay to ensure cleanup is complete and DOM is updated
        await new Promise(resolve => setTimeout(resolve, 100));
        if (cancelledRef.current || effectRunIdRef.current !== runId) {
          isInitializing.current = false;
          return;
        }

        // Double-check no iframe exists right before calling Canny
        const checkBeforeRender = document.querySelector('#canny-iframe');
        if (checkBeforeRender) {
          checkBeforeRender.remove();
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (cancelledRef.current || effectRunIdRef.current !== runId) {
          isInitializing.current = false;
          return;
        }

        // Reset initialization flag when board token changes
        widgetInitialized.current = false;

        const options: {
          boardToken: string;
          basePath: string | null;
          theme: 'light' | 'dark';
          ssoToken?: string;
        } = {
          boardToken,
          basePath: basePath,
          theme
        };

        if (ssoToken) {
          options.ssoToken = ssoToken;
        }

        if (cancelledRef.current || effectRunIdRef.current !== runId) {
          isInitializing.current = false;
          return;
        }

        window.Canny('render', options);
        
        widgetInitialized.current = true;
        isInitializing.current = false;
      } catch (error) {
        console.error('Failed to initialize Canny widget:', error);
        widgetInitialized.current = false;
        isInitializing.current = false;
      }
    };

    initWidget(runId);

    // Cleanup function - remove iframe when component unmounts or props change
    return () => {
      cancelledRef.current = true;
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      widgetInitialized.current = false;
      isInitializing.current = false;
      const allExistingIframes = document.querySelectorAll('#canny-iframe');
      if (allExistingIframes.length > 0) {
        allExistingIframes.forEach(iframe => iframe.remove());
      }
      
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [boardToken, basePath, theme, ssoToken]);

  return (
    <div 
      ref={containerRef}
      className="w-full h-full min-h-[600px] bg-canny-embed-bg"
      data-canny
    />
  );
};
