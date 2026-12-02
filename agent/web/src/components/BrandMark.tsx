interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 34, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g
        stroke="#e9ad4b"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity=".9"
      >
        <path d="M1.8 13.5L13.7 24" />
        <path d="M1.8 24L13.7 24" />
        <path d="M1.8 34.5L13.7 24" />
        <path d="M34.3 24L46.2 13.5" />
        <path d="M34.3 24L46.2 24" />
        <path d="M34.3 24L46.2 34.5" />
      </g>
      <path
        d="M21.9 10.9L5.7 36.6Q4 39.3 7.2 39.3H40.8Q44 39.3 42.3 36.6L26.1 10.9Q24 7.5 21.9 10.9Z"
        fill="#e8a441"
      />
      <g stroke="#5a3517" strokeLinecap="round" strokeLinejoin="round">
        <ellipse
          cx="18.8"
          cy="27.4"
          rx="3.9"
          ry="5"
          fill="#fff8ea"
          strokeWidth="1.7"
        />
        <ellipse
          cx="29.2"
          cy="27.4"
          rx="3.9"
          ry="5"
          fill="#fff8ea"
          strokeWidth="1.7"
        />
        <path
          d="M17.6 25L19.3 27.4L17.6 29.8"
          fill="none"
          strokeWidth="1.9"
        />
        <path d="M28 28H30.4" fill="none" strokeWidth="1.9" />
        <path
          d="M21.3 34.5Q24 36.8 26.7 34.5"
          fill="none"
          strokeWidth="1.9"
        />
      </g>
    </svg>
  );
}
