// Utility function for className merging
// This will be loaded and exposed to window.cn
function cn(...inputs) {
  const clsx = window.clsx;
  const twMerge = window.twMerge;
  
  if (twMerge && clsx) {
    return twMerge(clsx(inputs));
  }
  
  // Fallback if libraries aren't loaded
  return inputs.filter(Boolean).join(' ');
}

window.cn = cn;

