'use client';

/**
 * 清單與報表的篩選表單：條件放在網址，欄位一律跟網址一致。
 * 欄位用 defaultValue，只在建立時讀一次，所以網址的條件（applied）一變就重建。
 * 瀏覽器按「上一頁」時會自動填回離開前選的值，那些值不屬於這個網址，用 autoComplete="off" 關掉。
 */
export function FilterForm({
  applied,
  ...props
}: Omit<React.ComponentProps<'form'>, 'method' | 'role'> & { applied: unknown }) {
  return (
    <form
      key={JSON.stringify(applied)}
      method="GET"
      role="search"
      autoComplete="off"
      // 表單裡的連結都是「清除條件」：網址本來就沒有條件時不會重建，還沒套用的內容在這裡清掉。
      onClick={(e) => {
        if ((e.target as Element).closest('a')) e.currentTarget.reset();
      }}
      {...props}
    />
  );
}
