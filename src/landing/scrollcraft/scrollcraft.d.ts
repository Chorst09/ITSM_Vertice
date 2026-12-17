// Tipos mínimos do motor scroll-craft (vendorizado de nateherkai/scroll-craft, MIT).
export {};

declare global {
  interface ScrollCraftInstance {
    layout: () => void;
    destroy: () => void;
  }
  interface Window {
    ScrollCraft?: {
      mount: (root?: Element | string | Document, opts?: { lerp?: number }) => ScrollCraftInstance;
      reduce: boolean;
      instances: ScrollCraftInstance[];
    };
  }
}
