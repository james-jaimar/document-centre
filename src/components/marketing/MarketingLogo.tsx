import docCentreLogo from "@/assets/doc-centre-logo.svg";
import printShopLogo from "@/assets/print-shop-software-logo.png.asset.json";
import { getMarketingBrand } from "@/lib/marketingBrand";

export default function MarketingLogo({ className = "", height = 88 }: { className?: string; height?: number }) {
  const brand = getMarketingBrand();
  if (brand.isPrintShopSoftware) {
    return <img src={printShopLogo.url} alt={brand.name} width={1751} height={354} className={`h-auto w-[156px] sm:w-[240px] lg:w-[260px] max-w-full shrink-0 ${className}`} />;
  }
  return <img src={docCentreLogo} alt={brand.name} style={{ height }} className={`w-auto ${className}`} />;
}