/** The sign of everything that opens in place. */
export const Chevron = ({ class: className = "" }: { class?: string }) => (
    <svg
        aria-hidden="true"
        class={`size-4 flex-none fill-none stroke-current stroke-[1.7] text-quiet [stroke-linecap:round] [stroke-linejoin:round] ${className}`}
        viewBox="0 0 16 16"
    >
        <path d="m4 6 4 4 4-4" />
    </svg>
);
