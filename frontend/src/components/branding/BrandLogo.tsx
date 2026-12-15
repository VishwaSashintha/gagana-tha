import Image from 'next/image';
import { cn } from '@/lib/utils';

const sizes = {
  sm: 'h-9 w-9 rounded-md p-0.5',
  md: 'h-10 w-10 rounded-md p-0.5',
  lg: 'h-16 w-16 rounded-xl p-1.5',
} as const;

export function BrandLogo({
  size = 'md',
  className,
}: {
  size?: keyof typeof sizes;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center bg-white',
        sizes[size],
        className,
      )}
    >
      <Image
        src="/logo.png"
        alt="Gagana Tharu logo"
        width={794}
        height={768}
        priority
        className="h-full w-full object-contain"
      />
    </span>
  );
}
