import "./globals.css";

export const metadata = {
  title: "Hospital Pharmacy KPI Dashboard",
  description: "Hospital stock, purchase, consumption and bounce analytics prototype"
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
