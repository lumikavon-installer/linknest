import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, X, type LucideIcon } from "lucide-react";
export function Modal({
  title,
  subtitle,
  describedBy,
  onClose,
  children,
  footer,
  wide = false,
  returnFocus,
}: {
  title: string;
  subtitle?: string;
  describedBy?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  returnFocus?: HTMLElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => {
      const target =
        ref.current?.querySelector<HTMLElement>("[data-autofocus]") ||
        ref.current?.querySelector<HTMLElement>("input, select, textarea") ||
        ref.current?.querySelector<HTMLElement>("button");
      target?.focus();
    });
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key === "Tab" && ref.current) {
        const elements = Array.from(
          ref.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
          ),
        ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
        const first = elements[0];
        const last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = oldOverflow;
      document.removeEventListener("keydown", handler);
      // Restore after the browser has finished its own click/mousedown focus
      // handling; otherwise backdrop clicks leave focus on <body>. A stable
      // returnFocus survives dialog-to-dialog swaps (settings -> import).
      requestAnimationFrame(() => {
        const target = returnFocus?.isConnected ? returnFocus : previous;
        target?.focus();
      });
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal ${wide ? "modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        aria-describedby={describedBy}
        ref={ref}
      >
        <div className="modal-header">
          <div>
            <h2 id="modal-title" className="modal-heading">
              {title}
            </h2>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button
            className="icon-button"
            onClick={onClose}
            aria-label="关闭对话框"
          >
            <X size={20} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}
export function ActionMenu({
  label,
  items,
}: {
  label: string;
  items: MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !ref.current || !menuRef.current) return;
    const rect = ref.current.getBoundingClientRect();
    const menu = menuRef.current.getBoundingClientRect();
    setPosition({
      left: Math.max(
        12,
        Math.min(rect.right - menu.width, window.innerWidth - menu.width - 12),
      ),
      top:
        rect.bottom + menu.height + 12 > window.innerHeight
          ? Math.max(12, rect.top - menu.height - 5)
          : rect.bottom + 5,
    });
    menuRef.current
      .querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (
        !ref.current?.contains(e.target as Node) &&
        !menuRef.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        ref.current?.querySelector("button")?.focus();
      }
    };
    const resize = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", resize);
    };
  }, [open]);
  return (
    <div className="action-menu" ref={ref}>
      <button
        className="icon-button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <MoreHorizontal size={18} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="menu-popover"
            style={{
              position: "fixed",
              top: position.top,
              left: position.left,
              right: "auto",
              zIndex: 1100,
            }}
            role="menu"
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                setOpen(false);
                return;
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              const buttons = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "button:not(:disabled)",
                ),
              );
              const index = buttons.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              buttons[
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? buttons.length - 1
                    : (index +
                        (e.key === "ArrowDown" ? 1 : -1) +
                        buttons.length) %
                      buttons.length
              ]?.focus();
            }}
          >
            {items.map(
              (
                { label: labelText, icon: Icon, onClick, danger, disabled },
                index,
              ) => (
                <button
                  key={index}
                  role="menuitem"
                  className={`menu-item ${danger ? "danger" : ""}`}
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    // Return focus to the trigger before a dialog opens so the
                    // dialog can restore it when it closes.
                    ref.current?.querySelector("button")?.focus();
                    onClick();
                  }}
                >
                  {Icon && <Icon size={15} />}
                  <span>{labelText}</span>
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
