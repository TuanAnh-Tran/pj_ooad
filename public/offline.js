export function demoDashboard() {
  const amounts = [0,0,3200000,3900000,4700000,4400000,5100000,6200000,5800000,7100000,7300000,0];
  return {
    households: 8, residents: 8, received: amounts.reduce((a,b) => a+b,0), debt: 4850000, unread: 0,
    months: amounts.map((amount,i) => ({ month:i+1,amount })),
    categories: [
      { name:'Phí quản lý',amount:21200000 }, { name:'Gửi ô tô',amount:12500000 },
      { name:'Vệ sinh',amount:7010000 }, { name:'Tiền điện',amount:5990000 }, { name:'Gửi xe máy',amount:1100000 }
    ], recent: [
      { detail:'Ghi nhận khoản thu của căn hộ A-0801',actor:'Kế toán mẫu',created:new Date().toISOString(),action:'PAY' },
      { detail:'Cập nhật hồ sơ căn hộ A-0902',actor:'Quản trị mẫu',created:new Date().toISOString(),action:'UPDATE' }
    ]
  };
}
