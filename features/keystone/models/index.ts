import { User } from './User'
import { Role } from './Role'
import { OAuthApp } from './OAuthApp'
import { OAuthToken } from './OAuthToken'
import * as business from './business'
import * as catalog from './catalog'
import * as people from './people'
import * as orders from './orders'
import * as plant from './plant'
import * as delivery from './delivery'
import * as money from './money'
import * as issues from './issues'
import * as platform from './platform'

export const models = {
  User,
  Role,
  OAuthApp,
  OAuthToken,
  // business.ts
  StoreSettings: business.StoreSettings,
  Location: business.Location,
  ClosedDate: business.ClosedDate,
  RackLocation: business.RackLocation,
  AssemblySlot: business.AssemblySlot,
  Counter: business.Counter,
  // catalog.ts
  ServiceSection: catalog.ServiceSection,
  Product: catalog.Product,
  PriceList: catalog.PriceList,
  PriceListEntry: catalog.PriceListEntry,
  Upcharge: catalog.Upcharge,
  ItemNoteOption: catalog.ItemNoteOption,
  PreferenceOption: catalog.PreferenceOption,
  ReleaseForm: catalog.ReleaseForm,
  PromoCode: catalog.PromoCode,
  // people.ts
  Customer: people.Customer,
  CustomerAddress: people.CustomerAddress,
  BusinessAccount: people.BusinessAccount,
  AccountContact: people.AccountContact,
  SavedCard: people.SavedCard,
  // orders.ts
  Order: orders.Order,
  OrderLine: orders.OrderLine,
  Garment: orders.Garment,
  GarmentEvent: orders.GarmentEvent,
  OrderEvent: orders.OrderEvent,
  OrderAdjustment: orders.OrderAdjustment,
  OrderPhoto: orders.OrderPhoto,
  // plant.ts
  AlterationTask: plant.AlterationTask,
  TransferBatch: plant.TransferBatch,
  OutsourceVendor: plant.OutsourceVendor,
  OutsourceJob: plant.OutsourceJob,
  GarmentLabel: plant.GarmentLabel,
  // delivery.ts
  Route: delivery.Route,
  RouteSlot: delivery.RouteSlot,
  DeliveryStop: delivery.DeliveryStop,
  StopEvent: delivery.StopEvent,
  RouteRun: delivery.RouteRun,
  RecurringPickup: delivery.RecurringPickup,
  LockerSite: delivery.LockerSite,
  // money.ts
  PaymentProvider: money.PaymentProvider,
  Payment: money.Payment,
  PaymentAllocation: money.PaymentAllocation,
  Refund: money.Refund,
  CreditEntry: money.CreditEntry,
  Invoice: money.Invoice,
  DayClose: money.DayClose,
  DrawerPayout: money.DrawerPayout,
  PaymentWebhookEvent: money.PaymentWebhookEvent,
  // issues.ts
  OrderIssue: issues.OrderIssue,
  Claim: issues.Claim,
  ClaimLine: issues.ClaimLine,
  // platform.ts
  IdempotencyKey: platform.IdempotencyKey,
  ManagerApproval: platform.ManagerApproval,
  AuditEvent: platform.AuditEvent,
  NotificationLog: platform.NotificationLog,
  MessageTemplate: platform.MessageTemplate,
  JobRun: platform.JobRun,
}

export default models
