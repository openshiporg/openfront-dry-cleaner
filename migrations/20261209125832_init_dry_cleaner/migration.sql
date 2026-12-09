-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "password" TEXT NOT NULL,
    "role" TEXT,
    "phone" TEXT NOT NULL DEFAULT '',
    "pin" TEXT NOT NULL DEFAULT '',
    "defaultLocation" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "passwordResetToken" TEXT,
    "passwordResetIssuedAt" TIMESTAMP(3),
    "passwordResetRedeemedAt" TIMESTAMP(3),

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "canSeeOtherPeople" BOOLEAN NOT NULL DEFAULT false,
    "canEditOtherPeople" BOOLEAN NOT NULL DEFAULT false,
    "canManagePeople" BOOLEAN NOT NULL DEFAULT false,
    "canManageRoles" BOOLEAN NOT NULL DEFAULT false,
    "canAccessDashboard" BOOLEAN NOT NULL DEFAULT false,
    "canManageOrders" BOOLEAN NOT NULL DEFAULT false,
    "canTakePayments" BOOLEAN NOT NULL DEFAULT false,
    "canApproveMoney" BOOLEAN NOT NULL DEFAULT false,
    "canWorkPlant" BOOLEAN NOT NULL DEFAULT false,
    "canDrive" BOOLEAN NOT NULL DEFAULT false,
    "canManageDelivery" BOOLEAN NOT NULL DEFAULT false,
    "canManageCatalog" BOOLEAN NOT NULL DEFAULT false,
    "canManageCustomers" BOOLEAN NOT NULL DEFAULT false,
    "canManageAccounts" BOOLEAN NOT NULL DEFAULT false,
    "canManageIssues" BOOLEAN NOT NULL DEFAULT false,
    "canCloseDay" BOOLEAN NOT NULL DEFAULT false,
    "canViewReports" BOOLEAN NOT NULL DEFAULT false,
    "canManageSettings" BOOLEAN NOT NULL DEFAULT false,
    "canManageUsers" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthApp" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "clientId" TEXT NOT NULL DEFAULT '',
    "clientSecret" TEXT NOT NULL DEFAULT '',
    "tokenEndpointAuthMethod" TEXT DEFAULT 'client_secret_post',
    "redirectUris" JSONB DEFAULT '[]',
    "scopes" JSONB DEFAULT '["mcp:read","mcp:write"]',
    "webhookUrl" TEXT NOT NULL DEFAULT '',
    "status" TEXT DEFAULT 'active',
    "installUrl" TEXT NOT NULL DEFAULT '',
    "uninstallUrl" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "metadata" JSONB DEFAULT '{}',
    "developerEmail" TEXT NOT NULL DEFAULT '',
    "privacyPolicyUrl" TEXT NOT NULL DEFAULT '',
    "termsOfServiceUrl" TEXT NOT NULL DEFAULT '',
    "supportUrl" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthToken" (
    "id" TEXT NOT NULL,
    "tokenType" TEXT NOT NULL,
    "token" TEXT NOT NULL DEFAULT '',
    "clientId" TEXT NOT NULL DEFAULT '',
    "user" TEXT,
    "scopes" JSONB DEFAULT '[]',
    "redirectUri" TEXT NOT NULL DEFAULT '',
    "resource" TEXT NOT NULL DEFAULT '',
    "expiresAt" TIMESTAMP(3),
    "isRevoked" TEXT DEFAULT 'false',
    "authorizationCode" TEXT NOT NULL DEFAULT '',
    "refreshToken" TEXT NOT NULL DEFAULT '',
    "accessToken" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT '',
    "codeChallenge" TEXT NOT NULL DEFAULT '',
    "codeChallengeMethod" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreSettings" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "tagline" TEXT NOT NULL DEFAULT '',
    "logo_id" TEXT,
    "logo_filesize" INTEGER,
    "logo_width" INTEGER,
    "logo_height" INTEGER,
    "logo_extension" TEXT,
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "website" TEXT NOT NULL DEFAULT '',
    "currencyCode" TEXT NOT NULL DEFAULT 'USD',
    "locale" TEXT NOT NULL DEFAULT 'en-US',
    "timezone" TEXT NOT NULL DEFAULT 'America/New_York',
    "countryCode" TEXT NOT NULL DEFAULT 'US',
    "weightUnit" TEXT NOT NULL DEFAULT 'lb',
    "setupCompletedAt" TEXT NOT NULL DEFAULT '',
    "trackingLevel" TEXT NOT NULL DEFAULT 'order',
    "quickDropEnabled" BOOLEAN NOT NULL DEFAULT true,
    "autoReadyWhenAssembled" BOOLEAN NOT NULL DEFAULT true,
    "promptRackOnReady" BOOLEAN NOT NULL DEFAULT true,
    "promptBagCountOnReady" BOOLEAN NOT NULL DEFAULT true,
    "ticketStartNumber" INTEGER NOT NULL DEFAULT 10001,
    "tagLabelSize" TEXT NOT NULL DEFAULT '40x60mm',
    "standardTurnaroundDays" INTEGER NOT NULL DEFAULT 3,
    "cutoffTime" TEXT NOT NULL DEFAULT '10:00',
    "expressTurnaroundHours" INTEGER NOT NULL DEFAULT 24,
    "turnaroundSkipWeekdays" JSONB DEFAULT '[0]',
    "capacityExtraDays" INTEGER NOT NULL DEFAULT 0,
    "expressSurchargePct" INTEGER NOT NULL DEFAULT 50,
    "overrideLimitPct" INTEGER NOT NULL DEFAULT 20,
    "counterMinimumAmount" INTEGER NOT NULL DEFAULT 0,
    "deliveryMinimumAmount" INTEGER NOT NULL DEFAULT 3000,
    "lockerMinimumAmount" INTEGER NOT NULL DEFAULT 0,
    "expressMinimumAmount" INTEGER NOT NULL DEFAULT 0,
    "firstOrderDiscountPct" INTEGER NOT NULL DEFAULT 0,
    "requireApprovalOverEstimatePct" INTEGER NOT NULL DEFAULT 0,
    "pricesIncludeTax" BOOLEAN NOT NULL DEFAULT false,
    "taxDeliveryFee" BOOLEAN NOT NULL DEFAULT false,
    "taxExpressFee" BOOLEAN NOT NULL DEFAULT false,
    "cashRounding" TEXT NOT NULL DEFAULT 'none',
    "cashRoundingScope" TEXT NOT NULL DEFAULT 'cash_only',
    "counterPaymentTiming" TEXT NOT NULL DEFAULT 'at_pickup',
    "autoChargeOnReady" TEXT NOT NULL DEFAULT 'delivery_only',
    "requireCardForPickup" BOOLEAN NOT NULL DEFAULT true,
    "requirePaymentBeforeLockerCode" BOOLEAN NOT NULL DEFAULT true,
    "chargeRetryDays" JSONB DEFAULT '[1,4,9]',
    "tipsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "tipPresetsPct" JSONB DEFAULT '[10,15,20]',
    "acceptedTenders" JSONB DEFAULT '["cash","check","card_external","bank_transfer"]',
    "deliveryEnabled" BOOLEAN NOT NULL DEFAULT false,
    "deliveryFeeAmount" INTEGER NOT NULL DEFAULT 0,
    "deliveryFeeFreeOverAmount" INTEGER NOT NULL DEFAULT 0,
    "excludeDeliveryFeeFromDiscount" BOOLEAN NOT NULL DEFAULT true,
    "nothingOutFeeAmount" INTEGER NOT NULL DEFAULT 0,
    "pickupLeadHours" INTEGER NOT NULL DEFAULT 12,
    "pickupDaysShown" INTEGER NOT NULL DEFAULT 14,
    "minHoursPickupToDelivery" INTEGER NOT NULL DEFAULT 48,
    "customerCancelCutoffHours" INTEGER NOT NULL DEFAULT 2,
    "customerRescheduleCutoffHours" INTEGER NOT NULL DEFAULT 2,
    "customerPicksDeliverySlot" BOOLEAN NOT NULL DEFAULT true,
    "lockersEnabled" BOOLEAN NOT NULL DEFAULT false,
    "pickupReminderDays" JSONB DEFAULT '[3,10,30,60]',
    "unclaimedAfterDays" INTEGER NOT NULL DEFAULT 90,
    "unclaimedNoticeText" TEXT NOT NULL DEFAULT 'Items not collected within 90 days of the ready date may be disposed of as the law allows.',
    "ticketFooterText" TEXT NOT NULL DEFAULT '',
    "termsText" TEXT NOT NULL DEFAULT '',
    "claimPolicyText" TEXT NOT NULL DEFAULT '',
    "heroHeadline" TEXT NOT NULL DEFAULT '',
    "heroSubhead" TEXT NOT NULL DEFAULT '',
    "showPricesPublicly" BOOLEAN NOT NULL DEFAULT true,
    "servicesBlurb" TEXT NOT NULL DEFAULT '',
    "hours" JSONB DEFAULT '{"0":null,"1":{"open":"07:00","close":"19:00"},"2":{"open":"07:00","close":"19:00"},"3":{"open":"07:00","close":"19:00"},"4":{"open":"07:00","close":"19:00"},"5":{"open":"07:00","close":"19:00"},"6":{"open":"07:00","close":"19:00"}}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Location" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "code" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'store_and_plant',
    "address1" TEXT NOT NULL DEFAULT '',
    "address2" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "region" TEXT NOT NULL DEFAULT '',
    "postalCode" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "hours" JSONB DEFAULT '{"0":null,"1":{"open":"07:00","close":"19:00"},"2":{"open":"07:00","close":"19:00"},"3":{"open":"07:00","close":"19:00"},"4":{"open":"07:00","close":"19:00"},"5":{"open":"07:00","close":"19:00"},"6":{"open":"07:00","close":"19:00"}}',
    "taxRateBps" INTEGER NOT NULL DEFAULT 0,
    "taxName" TEXT NOT NULL DEFAULT 'Sales tax',
    "processingLocation" TEXT,
    "assemblySlotCount" INTEGER NOT NULL DEFAULT 60,
    "assemblyPiecesPerSlot" INTEGER NOT NULL DEFAULT 5,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClosedDate" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "location" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClosedDate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RackLocation" (
    "id" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'rack',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RackLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssemblySlot" (
    "id" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "order" TEXT,
    "pieceCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'empty',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssemblySlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counter" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "value" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceSection" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "slug" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'dry_clean',
    "color" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "showOnStorefront" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "section" TEXT NOT NULL,
    "pricingKind" TEXT NOT NULL DEFAULT 'piece',
    "piecesPerUnit" INTEGER NOT NULL DEFAULT 1,
    "minimumWeightGrams" INTEGER NOT NULL DEFAULT 0,
    "taxable" TEXT NOT NULL DEFAULT 'inherit',
    "requiresReleaseForm" TEXT,
    "turnaroundDaysOverride" INTEGER,
    "isOutsourcedByDefault" BOOLEAN NOT NULL DEFAULT false,
    "defaultVendor" TEXT,
    "lifeExpectancyYears" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "showOnStorefront" BOOLEAN NOT NULL DEFAULT true,
    "icon" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceList" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "isDefaultCounter" BOOLEAN NOT NULL DEFAULT false,
    "isDefaultDelivery" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceListEntry" (
    "id" TEXT NOT NULL,
    "priceList" TEXT NOT NULL,
    "product" TEXT NOT NULL,
    "price" INTEGER NOT NULL DEFAULT 0,
    "expressPrice" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceListEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Upcharge" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'amount',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "percentBps" INTEGER NOT NULL DEFAULT 0,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Upcharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemNoteOption" (
    "id" TEXT NOT NULL,
    "group" TEXT NOT NULL DEFAULT 'color',
    "label" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItemNoteOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreferenceOption" (
    "id" TEXT NOT NULL,
    "group" TEXT NOT NULL DEFAULT 'starch',
    "label" TEXT NOT NULL DEFAULT '',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreferenceOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseForm" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL DEFAULT '',
    "requiresSignature" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReleaseForm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromoCode" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'percent',
    "percentBps" INTEGER NOT NULL DEFAULT 0,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "minimumSubtotalAmount" INTEGER NOT NULL DEFAULT 0,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "maxUses" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "firstOrderOnly" BOOLEAN NOT NULL DEFAULT false,
    "oncePerCustomer" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromoCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL DEFAULT '',
    "lastName" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phoneLast4" TEXT NOT NULL DEFAULT '',
    "user" TEXT,
    "homeLocation" TEXT,
    "priceList" TEXT,
    "standingDiscountBps" INTEGER NOT NULL DEFAULT 0,
    "taxExempt" BOOLEAN NOT NULL DEFAULT false,
    "taxExemptNote" TEXT NOT NULL DEFAULT '',
    "preferences" JSONB DEFAULT '{}',
    "notes" TEXT NOT NULL DEFAULT '',
    "alertNote" TEXT NOT NULL DEFAULT '',
    "businessAccount" TEXT,
    "route" TEXT,
    "smsOptIn" BOOLEAN NOT NULL DEFAULT true,
    "emailOptIn" BOOLEAN NOT NULL DEFAULT true,
    "marketingOptIn" BOOLEAN NOT NULL DEFAULT false,
    "creditBalanceAmount" INTEGER NOT NULL DEFAULT 0,
    "orderCount" INTEGER NOT NULL DEFAULT 0,
    "lifetimeSpendAmount" INTEGER NOT NULL DEFAULT 0,
    "lastOrderAt" TIMESTAMP(3),
    "stripeCustomerId" TEXT NOT NULL DEFAULT '',
    "publicToken" TEXT,
    "mergedInto" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerAddress" (
    "id" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "address1" TEXT NOT NULL DEFAULT '',
    "address2" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "region" TEXT NOT NULL DEFAULT '',
    "postalCode" TEXT NOT NULL DEFAULT '',
    "instructions" TEXT NOT NULL DEFAULT '',
    "leaveAtDoorOk" BOOLEAN NOT NULL DEFAULT false,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessAccount" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "accountNumber" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'other',
    "billingEmail" TEXT NOT NULL DEFAULT '',
    "billingAddress1" TEXT NOT NULL DEFAULT '',
    "billingAddress2" TEXT NOT NULL DEFAULT '',
    "billingCity" TEXT NOT NULL DEFAULT '',
    "billingRegion" TEXT NOT NULL DEFAULT '',
    "billingPostalCode" TEXT NOT NULL DEFAULT '',
    "priceList" TEXT,
    "discountBps" INTEGER NOT NULL DEFAULT 0,
    "taxExempt" BOOLEAN NOT NULL DEFAULT false,
    "taxExemptNote" TEXT NOT NULL DEFAULT '',
    "billingCycle" TEXT NOT NULL DEFAULT 'monthly',
    "termsDays" INTEGER NOT NULL DEFAULT 15,
    "invoiceDateBasis" TEXT NOT NULL DEFAULT 'ready',
    "creditLimitAmount" INTEGER NOT NULL DEFAULT 0,
    "autoChargeCard" BOOLEAN NOT NULL DEFAULT false,
    "requireReference" BOOLEAN NOT NULL DEFAULT false,
    "referenceLabel" TEXT NOT NULL DEFAULT 'Room',
    "status" TEXT NOT NULL DEFAULT 'active',
    "balanceAmount" INTEGER NOT NULL DEFAULT 0,
    "lastStatementThrough" TIMESTAMP(3),
    "stripeCustomerId" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountContact" (
    "id" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "user" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "canPlaceOrders" BOOLEAN NOT NULL DEFAULT true,
    "canViewInvoices" BOOLEAN NOT NULL DEFAULT true,
    "canPay" BOOLEAN NOT NULL DEFAULT false,
    "publicToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedCard" (
    "id" TEXT NOT NULL,
    "customer" TEXT,
    "businessAccount" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'stripe',
    "providerCustomerId" TEXT NOT NULL DEFAULT '',
    "providerPaymentMethodId" TEXT NOT NULL DEFAULT '',
    "brand" TEXT NOT NULL DEFAULT '',
    "last4" TEXT NOT NULL DEFAULT '',
    "expMonth" INTEGER,
    "expYear" INTEGER,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "consentText" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "ticketNumber" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'standard',
    "channel" TEXT NOT NULL DEFAULT 'counter',
    "status" TEXT NOT NULL DEFAULT 'received',
    "paymentStatus" TEXT NOT NULL DEFAULT 'unpaid',
    "customer" TEXT NOT NULL,
    "businessAccount" TEXT,
    "accountReference" TEXT NOT NULL DEFAULT '',
    "intakeLocation" TEXT,
    "currentLocation" TEXT,
    "processingLocation" TEXT,
    "priceList" TEXT,
    "priceListName" TEXT NOT NULL DEFAULT '',
    "isQuickDrop" BOOLEAN NOT NULL DEFAULT false,
    "needsDetail" BOOLEAN NOT NULL DEFAULT false,
    "isExpress" BOOLEAN NOT NULL DEFAULT false,
    "onHold" BOOLEAN NOT NULL DEFAULT false,
    "holdReason" TEXT NOT NULL DEFAULT '',
    "hasOpenIssue" BOOLEAN NOT NULL DEFAULT false,
    "releasedShort" BOOLEAN NOT NULL DEFAULT false,
    "bagsIn" INTEGER NOT NULL DEFAULT 0,
    "pieceCount" INTEGER NOT NULL DEFAULT 0,
    "bagsOut" INTEGER NOT NULL DEFAULT 0,
    "hangingCount" INTEGER NOT NULL DEFAULT 0,
    "rackLabel" TEXT NOT NULL DEFAULT '',
    "promisedAt" TIMESTAMP(3),
    "plantDueAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "detailedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "estimateAmount" INTEGER NOT NULL DEFAULT 0,
    "subtotalAmount" INTEGER NOT NULL DEFAULT 0,
    "discountAmount" INTEGER NOT NULL DEFAULT 0,
    "feesAmount" INTEGER NOT NULL DEFAULT 0,
    "taxAmount" INTEGER NOT NULL DEFAULT 0,
    "tipAmount" INTEGER NOT NULL DEFAULT 0,
    "totalAmount" INTEGER NOT NULL DEFAULT 0,
    "paidAmount" INTEGER NOT NULL DEFAULT 0,
    "refundedAmount" INTEGER NOT NULL DEFAULT 0,
    "balanceAmount" INTEGER NOT NULL DEFAULT 0,
    "taxRateBps" INTEGER NOT NULL DEFAULT 0,
    "taxName" TEXT NOT NULL DEFAULT '',
    "pricesIncludeTax" BOOLEAN NOT NULL DEFAULT false,
    "taxExempt" BOOLEAN NOT NULL DEFAULT false,
    "currencyCode" TEXT NOT NULL DEFAULT 'USD',
    "promoCode" TEXT,
    "promoCodeText" TEXT NOT NULL DEFAULT '',
    "customerNote" TEXT NOT NULL DEFAULT '',
    "staffNote" TEXT NOT NULL DEFAULT '',
    "servicesRequested" JSONB DEFAULT '[]',
    "preferencesSnapshot" JSONB DEFAULT '{}',
    "redoOf" TEXT,
    "invoice" TEXT,
    "postedToAccountAt" TIMESTAMP(3),
    "lockerSite" TEXT,
    "lockerNumberIn" TEXT NOT NULL DEFAULT '',
    "lockerNumberOut" TEXT NOT NULL DEFAULT '',
    "lockerCodeOut" TEXT NOT NULL DEFAULT '',
    "releasedBy" TEXT,
    "createdBy" TEXT,
    "detailedBy" TEXT,
    "releaseOverrideReason" TEXT NOT NULL DEFAULT '',
    "pickupRemindersSent" INTEGER NOT NULL DEFAULT 0,
    "noticeSentAt" TIMESTAMP(3),
    "disposition" TEXT NOT NULL DEFAULT 'none',
    "disposedAt" TIMESTAMP(3),
    "disposedBy" TEXT,
    "chargeAttempts" INTEGER NOT NULL DEFAULT 0,
    "nextChargeAt" TIMESTAMP(3),
    "idempotencyKey" TEXT,
    "publicToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderLine" (
    "id" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "product" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'piece',
    "name" TEXT NOT NULL DEFAULT '',
    "sectionKind" TEXT NOT NULL DEFAULT '',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "piecesPerUnit" INTEGER NOT NULL DEFAULT 1,
    "weightGrams" INTEGER NOT NULL DEFAULT 0,
    "reweighGrams" INTEGER,
    "unitPrice" INTEGER NOT NULL DEFAULT 0,
    "listUnitPrice" INTEGER NOT NULL DEFAULT 0,
    "baseAmount" INTEGER NOT NULL DEFAULT 0,
    "upcharges" JSONB DEFAULT '[]',
    "upchargeAmount" INTEGER NOT NULL DEFAULT 0,
    "discountAmount" INTEGER NOT NULL DEFAULT 0,
    "orderDiscountAmount" INTEGER NOT NULL DEFAULT 0,
    "overrideReason" TEXT NOT NULL DEFAULT '',
    "overrideApprovedBy" TEXT,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "taxAmount" INTEGER NOT NULL DEFAULT 0,
    "totalAmount" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT NOT NULL DEFAULT '',
    "itemNotes" JSONB DEFAULT '[]',
    "releaseFormText" TEXT NOT NULL DEFAULT '',
    "releaseAcceptedAt" TIMESTAMP(3),
    "releaseAcceptedBy" TEXT NOT NULL DEFAULT '',
    "dueAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'active',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Garment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "labelCode" TEXT NOT NULL DEFAULT '',
    "order" TEXT NOT NULL,
    "line" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'piece',
    "pieceIndex" INTEGER NOT NULL DEFAULT 1,
    "stage" TEXT NOT NULL DEFAULT 'tagged',
    "stageBeforeSide" TEXT NOT NULL DEFAULT '',
    "location" TEXT,
    "assemblySlot" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '',
    "brand" TEXT NOT NULL DEFAULT '',
    "material" TEXT NOT NULL DEFAULT '',
    "pattern" TEXT NOT NULL DEFAULT '',
    "conditionNotes" JSONB DEFAULT '[]',
    "conditionText" TEXT NOT NULL DEFAULT '',
    "redoCount" INTEGER NOT NULL DEFAULT 0,
    "lastRedoReason" TEXT NOT NULL DEFAULT '',
    "redoOfGarment" TEXT,
    "outsourceJob" TEXT,
    "lastScannedAt" TIMESTAMP(3),
    "lastScannedBy" TEXT,
    "pressedBy" TEXT,
    "pressedAt" TIMESTAMP(3),
    "claimStatus" TEXT NOT NULL DEFAULT 'none',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Garment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GarmentEvent" (
    "id" TEXT NOT NULL,
    "garment" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "fromStage" TEXT NOT NULL DEFAULT '',
    "toStage" TEXT NOT NULL DEFAULT '',
    "mode" TEXT NOT NULL DEFAULT 'move',
    "location" TEXT,
    "actor" TEXT,
    "reason" TEXT NOT NULL DEFAULT '',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GarmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderEvent" (
    "id" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'status',
    "fromStatus" TEXT NOT NULL DEFAULT '',
    "toStatus" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "data" JSONB DEFAULT '{}',
    "actor" TEXT,
    "actorKind" TEXT NOT NULL DEFAULT 'staff',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderAdjustment" (
    "id" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'manual_discount',
    "label" TEXT NOT NULL DEFAULT '',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "taxable" BOOLEAN NOT NULL DEFAULT false,
    "taxAmount" INTEGER NOT NULL DEFAULT 0,
    "percentBps" INTEGER NOT NULL DEFAULT 0,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "approvedBy" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderPhoto" (
    "id" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "garment" TEXT,
    "stop" TEXT,
    "claim" TEXT,
    "issue" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'intake',
    "image_filesize" INTEGER,
    "image_filename" TEXT,
    "contentType" TEXT NOT NULL DEFAULT '',
    "takenBy" TEXT,
    "byCustomer" BOOLEAN NOT NULL DEFAULT false,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlterationTask" (
    "id" TEXT NOT NULL,
    "line" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "detail" TEXT NOT NULL DEFAULT '',
    "priceAmount" INTEGER NOT NULL DEFAULT 0,
    "assignedTo" TEXT,
    "vendor" TEXT,
    "status" TEXT NOT NULL DEFAULT 'todo',
    "dueAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "doneBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlterationTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransferBatch" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "fromLocation" TEXT NOT NULL,
    "toLocation" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'to_plant',
    "status" TEXT NOT NULL DEFAULT 'open',
    "bagCountOut" INTEGER NOT NULL DEFAULT 0,
    "pieceCountOut" INTEGER NOT NULL DEFAULT 0,
    "bagCountIn" INTEGER NOT NULL DEFAULT 0,
    "pieceCountIn" INTEGER NOT NULL DEFAULT 0,
    "discrepancyNote" TEXT NOT NULL DEFAULT '',
    "discrepancies" JSONB DEFAULT '[]',
    "driver" TEXT,
    "createdBy" TEXT,
    "departedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "receivedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransferBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutsourceVendor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "services" TEXT NOT NULL DEFAULT '',
    "typicalDays" INTEGER NOT NULL DEFAULT 7,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutsourceVendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutsourceJob" (
    "id" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "dueBackAt" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "costAmount" INTEGER NOT NULL DEFAULT 0,
    "vendorReference" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'out',
    "note" TEXT NOT NULL DEFAULT '',
    "sentBy" TEXT,
    "receivedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutsourceJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GarmentLabel" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "customer" TEXT,
    "product" TEXT,
    "brand" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '',
    "upcharges" JSONB DEFAULT '[]',
    "lastOrder" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GarmentLabel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Route" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "postalCodes" JSONB DEFAULT '[]',
    "priceList" TEXT,
    "deliveryFeeAmount" INTEGER,
    "minimumAmount" INTEGER,
    "defaultDriver" TEXT,
    "location" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Route_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RouteSlot" (
    "id" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL DEFAULT '',
    "endTime" TEXT NOT NULL DEFAULT '',
    "maxBookings" INTEGER NOT NULL DEFAULT 10,
    "availableFor" TEXT NOT NULL DEFAULT 'both',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RouteSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryStop" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'pickup',
    "source" TEXT NOT NULL DEFAULT 'address',
    "order" TEXT NOT NULL,
    "customer" TEXT,
    "route" TEXT,
    "slot" TEXT,
    "date" DATE NOT NULL,
    "windowStart" TEXT NOT NULL DEFAULT '',
    "windowEnd" TEXT NOT NULL DEFAULT '',
    "contactName" TEXT NOT NULL DEFAULT '',
    "contactPhone" TEXT NOT NULL DEFAULT '',
    "address1" TEXT NOT NULL DEFAULT '',
    "address2" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "region" TEXT NOT NULL DEFAULT '',
    "postalCode" TEXT NOT NULL DEFAULT '',
    "instructions" TEXT NOT NULL DEFAULT '',
    "leaveAtDoorOk" BOOLEAN NOT NULL DEFAULT false,
    "lockerSite" TEXT,
    "lockerNumber" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "run" TEXT,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "driver" TEXT,
    "bagCount" INTEGER NOT NULL DEFAULT 0,
    "pieceCount" INTEGER NOT NULL DEFAULT 0,
    "proofNote" TEXT NOT NULL DEFAULT '',
    "leftAt" TEXT NOT NULL DEFAULT 'none',
    "failReason" TEXT NOT NULL DEFAULT 'none',
    "failNote" TEXT NOT NULL DEFAULT '',
    "rescheduledFrom" TEXT,
    "recurring" TEXT,
    "arrivedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StopEvent" (
    "id" TEXT NOT NULL,
    "stop" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL DEFAULT '',
    "toStatus" TEXT NOT NULL DEFAULT '',
    "actor" TEXT,
    "actorKind" TEXT NOT NULL DEFAULT 'staff',
    "note" TEXT NOT NULL DEFAULT '',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StopEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RouteRun" (
    "id" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "driver" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RouteRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurringPickup" (
    "id" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "address" TEXT,
    "route" TEXT,
    "slot" TEXT,
    "frequency" TEXT NOT NULL DEFAULT 'weekly',
    "nextDate" DATE,
    "autoDeliverySlot" TEXT,
    "servicesRequested" JSONB DEFAULT '[]',
    "bagCount" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'active',
    "skipDates" JSONB DEFAULT '[]',
    "lastGeneratedFor" DATE,
    "lastReminderFor" DATE,
    "publicToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecurringPickup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LockerSite" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'regular',
    "address1" TEXT NOT NULL DEFAULT '',
    "address2" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "region" TEXT NOT NULL DEFAULT '',
    "postalCode" TEXT NOT NULL DEFAULT '',
    "lockerMin" INTEGER NOT NULL DEFAULT 1,
    "lockerMax" INTEGER NOT NULL DEFAULT 20,
    "route" TEXT,
    "location" TEXT,
    "instructions" TEXT NOT NULL DEFAULT '',
    "deliveryFeeAmount" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LockerSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentProvider" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "code" TEXT NOT NULL DEFAULT '',
    "isInstalled" BOOLEAN NOT NULL DEFAULT true,
    "createPaymentFunction" TEXT NOT NULL DEFAULT '',
    "getPaymentStatusFunction" TEXT NOT NULL DEFAULT '',
    "capturePaymentFunction" TEXT NOT NULL DEFAULT '',
    "refundPaymentFunction" TEXT NOT NULL DEFAULT '',
    "handleWebhookFunction" TEXT NOT NULL DEFAULT '',
    "metadata" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "provider" TEXT,
    "tender" TEXT NOT NULL DEFAULT 'cash',
    "purpose" TEXT NOT NULL DEFAULT 'order',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "tipAmount" INTEGER NOT NULL DEFAULT 0,
    "refundedAmount" INTEGER NOT NULL DEFAULT 0,
    "bonusAmount" INTEGER NOT NULL DEFAULT 0,
    "roundingAmount" INTEGER NOT NULL DEFAULT 0,
    "currencyCode" TEXT NOT NULL DEFAULT 'USD',
    "customer" TEXT,
    "businessAccount" TEXT,
    "invoice" TEXT,
    "providerPaymentId" TEXT NOT NULL DEFAULT '',
    "providerSessionId" TEXT NOT NULL DEFAULT '',
    "savedCard" TEXT,
    "idempotencyKey" TEXT NOT NULL DEFAULT '',
    "reference" TEXT NOT NULL DEFAULT '',
    "failureCode" TEXT NOT NULL DEFAULT '',
    "failureMessage" TEXT NOT NULL DEFAULT '',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMP(3),
    "takenBy" TEXT,
    "location" TEXT,
    "businessDate" DATE,
    "capturedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAllocation" (
    "id" TEXT NOT NULL,
    "payment" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "refundedAmount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "payment" TEXT NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "method" TEXT NOT NULL DEFAULT 'cash',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "providerRefundId" TEXT NOT NULL DEFAULT '',
    "failureMessage" TEXT NOT NULL DEFAULT '',
    "idempotencyKey" TEXT NOT NULL DEFAULT '',
    "allocations" JSONB DEFAULT '[]',
    "approvedBy" TEXT,
    "requestedBy" TEXT,
    "claim" TEXT,
    "location" TEXT,
    "businessDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditEntry" (
    "id" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL DEFAULT 'adjustment',
    "order" TEXT,
    "payment" TEXT,
    "claim" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "actor" TEXT,
    "key" TEXT NOT NULL DEFAULT '',
    "balanceAfterAmount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "invoiceNumber" TEXT,
    "businessAccount" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "periodStart" DATE,
    "periodEnd" DATE,
    "issuedAt" TIMESTAMP(3),
    "dueDate" DATE,
    "subtotalAmount" INTEGER NOT NULL DEFAULT 0,
    "discountAmount" INTEGER NOT NULL DEFAULT 0,
    "taxAmount" INTEGER NOT NULL DEFAULT 0,
    "totalAmount" INTEGER NOT NULL DEFAULT 0,
    "paidAmount" INTEGER NOT NULL DEFAULT 0,
    "balanceAmount" INTEGER NOT NULL DEFAULT 0,
    "currencyCode" TEXT NOT NULL DEFAULT 'USD',
    "poNumber" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "publicToken" TEXT,
    "idempotencyKey" TEXT,
    "sentAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DayClose" (
    "id" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'closed',
    "expected" JSONB DEFAULT '{}',
    "countedCashAmount" INTEGER NOT NULL DEFAULT 0,
    "overShortAmount" INTEGER NOT NULL DEFAULT 0,
    "payoutsAmount" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "closedBy" TEXT,
    "closedAt" TIMESTAMP(3),
    "reopenedBy" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "reopenReason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DayClose_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DrawerPayout" (
    "id" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "by" TEXT,
    "key" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DrawerPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT '',
    "eventId" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT '',
    "payload" JSONB DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'received',
    "error" TEXT NOT NULL DEFAULT '',
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderIssue" (
    "id" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'other',
    "description" TEXT NOT NULL DEFAULT '',
    "stageWhenReported" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'open',
    "resolution" TEXT NOT NULL DEFAULT '',
    "reportedBy" TEXT,
    "reportedByCustomer" BOOLEAN NOT NULL DEFAULT false,
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "redoOrder" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Claim" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "customer" TEXT NOT NULL,
    "order" TEXT NOT NULL,
    "issue" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'damaged',
    "status" TEXT NOT NULL DEFAULT 'open',
    "customerStatement" TEXT NOT NULL DEFAULT '',
    "investigationNotes" TEXT NOT NULL DEFAULT '',
    "responsibility" TEXT NOT NULL DEFAULT 'undetermined',
    "offeredAmount" INTEGER NOT NULL DEFAULT 0,
    "settledAmount" INTEGER NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL DEFAULT 'account_credit',
    "waiveOrderCharges" BOOLEAN NOT NULL DEFAULT false,
    "denialReason" TEXT NOT NULL DEFAULT '',
    "offeredAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "acceptedVia" TEXT NOT NULL DEFAULT 'none',
    "settledAt" TIMESTAMP(3),
    "handledBy" TEXT,
    "openedBy" TEXT,
    "openedByCustomer" BOOLEAN NOT NULL DEFAULT false,
    "publicToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimLine" (
    "id" TEXT NOT NULL,
    "claim" TEXT NOT NULL,
    "garment" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "replacementCostAmount" INTEGER NOT NULL DEFAULT 0,
    "purchasedOn" DATE,
    "ageMonths" INTEGER,
    "lifeExpectancyYears" INTEGER,
    "condition" TEXT NOT NULL DEFAULT 'average',
    "straightLinePct" INTEGER NOT NULL DEFAULT 0,
    "adjustmentPct" INTEGER NOT NULL DEFAULT 0,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClaimLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT '',
    "scope" TEXT NOT NULL DEFAULT '',
    "requestHash" TEXT NOT NULL DEFAULT '',
    "result" JSONB,
    "status" TEXT NOT NULL DEFAULT 'started',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManagerApproval" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT '',
    "subjectKind" TEXT NOT NULL DEFAULT '',
    "subjectId" TEXT NOT NULL DEFAULT '',
    "requestedBy" TEXT,
    "approvedBy" TEXT,
    "reason" TEXT NOT NULL DEFAULT '',
    "amount" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'approved',
    "tokenHash" TEXT,
    "expiresAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManagerApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "actor" TEXT,
    "action" TEXT NOT NULL DEFAULT '',
    "subjectKind" TEXT NOT NULL DEFAULT '',
    "subjectId" TEXT NOT NULL DEFAULT '',
    "before" JSONB,
    "after" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT '',
    "channel" TEXT NOT NULL DEFAULT 'email',
    "to" TEXT NOT NULL DEFAULT '',
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'skipped',
    "error" TEXT NOT NULL DEFAULT '',
    "customer" TEXT,
    "order" TEXT,
    "stop" TEXT,
    "invoice" TEXT,
    "claim" TEXT,
    "deliveryKey" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT '',
    "smsText" TEXT NOT NULL DEFAULT '',
    "emailSubject" TEXT NOT NULL DEFAULT '',
    "emailBody" TEXT NOT NULL DEFAULT '',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRun" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "result" JSONB,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_Location_staff" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "_ServiceSection_upcharges" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "_Product_upcharges" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "_Order_transfers" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "_Garment_issues" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "User_defaultLocation_idx" ON "User"("defaultLocation");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthApp_clientId_key" ON "OAuthApp"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthToken_token_key" ON "OAuthToken"("token");

-- CreateIndex
CREATE INDEX "OAuthToken_clientId_idx" ON "OAuthToken"("clientId");

-- CreateIndex
CREATE INDEX "OAuthToken_user_idx" ON "OAuthToken"("user");

-- CreateIndex
CREATE UNIQUE INDEX "Location_code_key" ON "Location"("code");

-- CreateIndex
CREATE INDEX "Location_processingLocation_idx" ON "Location"("processingLocation");

-- CreateIndex
CREATE INDEX "ClosedDate_date_idx" ON "ClosedDate"("date");

-- CreateIndex
CREATE INDEX "ClosedDate_location_idx" ON "ClosedDate"("location");

-- CreateIndex
CREATE INDEX "RackLocation_location_idx" ON "RackLocation"("location");

-- CreateIndex
CREATE UNIQUE INDEX "RackLocation_location_label_key" ON "RackLocation"("location", "label");

-- CreateIndex
CREATE INDEX "AssemblySlot_location_idx" ON "AssemblySlot"("location");

-- CreateIndex
CREATE INDEX "AssemblySlot_order_idx" ON "AssemblySlot"("order");

-- CreateIndex
CREATE UNIQUE INDEX "AssemblySlot_location_number_key" ON "AssemblySlot"("location", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Counter_name_key" ON "Counter"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceSection_slug_key" ON "ServiceSection"("slug");

-- CreateIndex
CREATE INDEX "Product_section_idx" ON "Product"("section");

-- CreateIndex
CREATE INDEX "Product_requiresReleaseForm_idx" ON "Product"("requiresReleaseForm");

-- CreateIndex
CREATE INDEX "Product_defaultVendor_idx" ON "Product"("defaultVendor");

-- CreateIndex
CREATE INDEX "Product_section_sortOrder_idx" ON "Product"("section", "sortOrder");

-- CreateIndex
CREATE INDEX "PriceListEntry_priceList_idx" ON "PriceListEntry"("priceList");

-- CreateIndex
CREATE INDEX "PriceListEntry_product_idx" ON "PriceListEntry"("product");

-- CreateIndex
CREATE UNIQUE INDEX "PriceListEntry_priceList_product_key" ON "PriceListEntry"("priceList", "product");

-- CreateIndex
CREATE UNIQUE INDEX "PromoCode_code_key" ON "PromoCode"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_user_key" ON "Customer"("user");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_publicToken_key" ON "Customer"("publicToken");

-- CreateIndex
CREATE INDEX "Customer_phone_idx" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "Customer_email_idx" ON "Customer"("email");

-- CreateIndex
CREATE INDEX "Customer_phoneLast4_idx" ON "Customer"("phoneLast4");

-- CreateIndex
CREATE INDEX "Customer_homeLocation_idx" ON "Customer"("homeLocation");

-- CreateIndex
CREATE INDEX "Customer_priceList_idx" ON "Customer"("priceList");

-- CreateIndex
CREATE INDEX "Customer_businessAccount_idx" ON "Customer"("businessAccount");

-- CreateIndex
CREATE INDEX "Customer_route_idx" ON "Customer"("route");

-- CreateIndex
CREATE INDEX "Customer_mergedInto_idx" ON "Customer"("mergedInto");

-- CreateIndex
CREATE INDEX "CustomerAddress_customer_idx" ON "CustomerAddress"("customer");

-- CreateIndex
CREATE INDEX "CustomerAddress_postalCode_idx" ON "CustomerAddress"("postalCode");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessAccount_accountNumber_key" ON "BusinessAccount"("accountNumber");

-- CreateIndex
CREATE INDEX "BusinessAccount_priceList_idx" ON "BusinessAccount"("priceList");

-- CreateIndex
CREATE UNIQUE INDEX "AccountContact_publicToken_key" ON "AccountContact"("publicToken");

-- CreateIndex
CREATE INDEX "AccountContact_account_idx" ON "AccountContact"("account");

-- CreateIndex
CREATE INDEX "AccountContact_user_idx" ON "AccountContact"("user");

-- CreateIndex
CREATE INDEX "AccountContact_email_idx" ON "AccountContact"("email");

-- CreateIndex
CREATE INDEX "SavedCard_customer_idx" ON "SavedCard"("customer");

-- CreateIndex
CREATE INDEX "SavedCard_businessAccount_idx" ON "SavedCard"("businessAccount");

-- CreateIndex
CREATE INDEX "SavedCard_providerPaymentMethodId_idx" ON "SavedCard"("providerPaymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_ticketNumber_key" ON "Order"("ticketNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Order_idempotencyKey_key" ON "Order"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Order_publicToken_key" ON "Order"("publicToken");

-- CreateIndex
CREATE INDEX "Order_status_idx" ON "Order"("status");

-- CreateIndex
CREATE INDEX "Order_paymentStatus_idx" ON "Order"("paymentStatus");

-- CreateIndex
CREATE INDEX "Order_customer_idx" ON "Order"("customer");

-- CreateIndex
CREATE INDEX "Order_businessAccount_idx" ON "Order"("businessAccount");

-- CreateIndex
CREATE INDEX "Order_intakeLocation_idx" ON "Order"("intakeLocation");

-- CreateIndex
CREATE INDEX "Order_currentLocation_idx" ON "Order"("currentLocation");

-- CreateIndex
CREATE INDEX "Order_processingLocation_idx" ON "Order"("processingLocation");

-- CreateIndex
CREATE INDEX "Order_priceList_idx" ON "Order"("priceList");

-- CreateIndex
CREATE INDEX "Order_rackLabel_idx" ON "Order"("rackLabel");

-- CreateIndex
CREATE INDEX "Order_promisedAt_idx" ON "Order"("promisedAt");

-- CreateIndex
CREATE INDEX "Order_readyAt_idx" ON "Order"("readyAt");

-- CreateIndex
CREATE INDEX "Order_promoCode_idx" ON "Order"("promoCode");

-- CreateIndex
CREATE INDEX "Order_redoOf_idx" ON "Order"("redoOf");

-- CreateIndex
CREATE INDEX "Order_invoice_idx" ON "Order"("invoice");

-- CreateIndex
CREATE INDEX "Order_lockerSite_idx" ON "Order"("lockerSite");

-- CreateIndex
CREATE INDEX "Order_releasedBy_idx" ON "Order"("releasedBy");

-- CreateIndex
CREATE INDEX "Order_createdBy_idx" ON "Order"("createdBy");

-- CreateIndex
CREATE INDEX "Order_detailedBy_idx" ON "Order"("detailedBy");

-- CreateIndex
CREATE INDEX "Order_disposedBy_idx" ON "Order"("disposedBy");

-- CreateIndex
CREATE INDEX "Order_status_promisedAt_idx" ON "Order"("status", "promisedAt");

-- CreateIndex
CREATE INDEX "Order_customer_createdAt_idx" ON "Order"("customer", "createdAt");

-- CreateIndex
CREATE INDEX "Order_currentLocation_status_idx" ON "Order"("currentLocation", "status");

-- CreateIndex
CREATE INDEX "Order_businessAccount_invoice_idx" ON "Order"("businessAccount", "invoice");

-- CreateIndex
CREATE INDEX "Order_paymentStatus_status_idx" ON "Order"("paymentStatus", "status");

-- CreateIndex
CREATE INDEX "OrderLine_order_idx" ON "OrderLine"("order");

-- CreateIndex
CREATE INDEX "OrderLine_product_idx" ON "OrderLine"("product");

-- CreateIndex
CREATE INDEX "OrderLine_overrideApprovedBy_idx" ON "OrderLine"("overrideApprovedBy");

-- CreateIndex
CREATE INDEX "OrderLine_order_sortOrder_idx" ON "OrderLine"("order", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "Garment_code_key" ON "Garment"("code");

-- CreateIndex
CREATE INDEX "Garment_labelCode_idx" ON "Garment"("labelCode");

-- CreateIndex
CREATE INDEX "Garment_order_idx" ON "Garment"("order");

-- CreateIndex
CREATE INDEX "Garment_line_idx" ON "Garment"("line");

-- CreateIndex
CREATE INDEX "Garment_stage_idx" ON "Garment"("stage");

-- CreateIndex
CREATE INDEX "Garment_location_idx" ON "Garment"("location");

-- CreateIndex
CREATE INDEX "Garment_assemblySlot_idx" ON "Garment"("assemblySlot");

-- CreateIndex
CREATE INDEX "Garment_redoOfGarment_idx" ON "Garment"("redoOfGarment");

-- CreateIndex
CREATE INDEX "Garment_outsourceJob_idx" ON "Garment"("outsourceJob");

-- CreateIndex
CREATE INDEX "Garment_lastScannedBy_idx" ON "Garment"("lastScannedBy");

-- CreateIndex
CREATE INDEX "Garment_pressedBy_idx" ON "Garment"("pressedBy");

-- CreateIndex
CREATE INDEX "Garment_stage_location_idx" ON "Garment"("stage", "location");

-- CreateIndex
CREATE INDEX "Garment_pressedBy_pressedAt_idx" ON "Garment"("pressedBy", "pressedAt");

-- CreateIndex
CREATE INDEX "GarmentEvent_garment_idx" ON "GarmentEvent"("garment");

-- CreateIndex
CREATE INDEX "GarmentEvent_order_idx" ON "GarmentEvent"("order");

-- CreateIndex
CREATE INDEX "GarmentEvent_location_idx" ON "GarmentEvent"("location");

-- CreateIndex
CREATE INDEX "GarmentEvent_actor_idx" ON "GarmentEvent"("actor");

-- CreateIndex
CREATE INDEX "GarmentEvent_garment_at_idx" ON "GarmentEvent"("garment", "at");

-- CreateIndex
CREATE INDEX "GarmentEvent_actor_at_idx" ON "GarmentEvent"("actor", "at");

-- CreateIndex
CREATE INDEX "OrderEvent_order_idx" ON "OrderEvent"("order");

-- CreateIndex
CREATE INDEX "OrderEvent_actor_idx" ON "OrderEvent"("actor");

-- CreateIndex
CREATE INDEX "OrderEvent_order_at_idx" ON "OrderEvent"("order", "at");

-- CreateIndex
CREATE INDEX "OrderAdjustment_order_idx" ON "OrderAdjustment"("order");

-- CreateIndex
CREATE INDEX "OrderAdjustment_approvedBy_idx" ON "OrderAdjustment"("approvedBy");

-- CreateIndex
CREATE INDEX "OrderPhoto_order_idx" ON "OrderPhoto"("order");

-- CreateIndex
CREATE INDEX "OrderPhoto_garment_idx" ON "OrderPhoto"("garment");

-- CreateIndex
CREATE INDEX "OrderPhoto_stop_idx" ON "OrderPhoto"("stop");

-- CreateIndex
CREATE INDEX "OrderPhoto_claim_idx" ON "OrderPhoto"("claim");

-- CreateIndex
CREATE INDEX "OrderPhoto_issue_idx" ON "OrderPhoto"("issue");

-- CreateIndex
CREATE INDEX "OrderPhoto_takenBy_idx" ON "OrderPhoto"("takenBy");

-- CreateIndex
CREATE INDEX "AlterationTask_line_idx" ON "AlterationTask"("line");

-- CreateIndex
CREATE INDEX "AlterationTask_order_idx" ON "AlterationTask"("order");

-- CreateIndex
CREATE INDEX "AlterationTask_assignedTo_idx" ON "AlterationTask"("assignedTo");

-- CreateIndex
CREATE INDEX "AlterationTask_vendor_idx" ON "AlterationTask"("vendor");

-- CreateIndex
CREATE INDEX "AlterationTask_status_idx" ON "AlterationTask"("status");

-- CreateIndex
CREATE INDEX "AlterationTask_dueAt_idx" ON "AlterationTask"("dueAt");

-- CreateIndex
CREATE INDEX "AlterationTask_doneBy_idx" ON "AlterationTask"("doneBy");

-- CreateIndex
CREATE UNIQUE INDEX "TransferBatch_number_key" ON "TransferBatch"("number");

-- CreateIndex
CREATE INDEX "TransferBatch_fromLocation_idx" ON "TransferBatch"("fromLocation");

-- CreateIndex
CREATE INDEX "TransferBatch_toLocation_idx" ON "TransferBatch"("toLocation");

-- CreateIndex
CREATE INDEX "TransferBatch_status_idx" ON "TransferBatch"("status");

-- CreateIndex
CREATE INDEX "TransferBatch_driver_idx" ON "TransferBatch"("driver");

-- CreateIndex
CREATE INDEX "TransferBatch_createdBy_idx" ON "TransferBatch"("createdBy");

-- CreateIndex
CREATE INDEX "TransferBatch_receivedBy_idx" ON "TransferBatch"("receivedBy");

-- CreateIndex
CREATE INDEX "OutsourceJob_vendor_idx" ON "OutsourceJob"("vendor");

-- CreateIndex
CREATE INDEX "OutsourceJob_dueBackAt_idx" ON "OutsourceJob"("dueBackAt");

-- CreateIndex
CREATE INDEX "OutsourceJob_status_idx" ON "OutsourceJob"("status");

-- CreateIndex
CREATE INDEX "OutsourceJob_sentBy_idx" ON "OutsourceJob"("sentBy");

-- CreateIndex
CREATE INDEX "OutsourceJob_receivedBy_idx" ON "OutsourceJob"("receivedBy");

-- CreateIndex
CREATE UNIQUE INDEX "GarmentLabel_code_key" ON "GarmentLabel"("code");

-- CreateIndex
CREATE INDEX "GarmentLabel_customer_idx" ON "GarmentLabel"("customer");

-- CreateIndex
CREATE INDEX "GarmentLabel_product_idx" ON "GarmentLabel"("product");

-- CreateIndex
CREATE INDEX "GarmentLabel_lastOrder_idx" ON "GarmentLabel"("lastOrder");

-- CreateIndex
CREATE INDEX "Route_priceList_idx" ON "Route"("priceList");

-- CreateIndex
CREATE INDEX "Route_defaultDriver_idx" ON "Route"("defaultDriver");

-- CreateIndex
CREATE INDEX "Route_location_idx" ON "Route"("location");

-- CreateIndex
CREATE INDEX "RouteSlot_route_idx" ON "RouteSlot"("route");

-- CreateIndex
CREATE INDEX "RouteSlot_route_weekday_idx" ON "RouteSlot"("route", "weekday");

-- CreateIndex
CREATE INDEX "DeliveryStop_order_idx" ON "DeliveryStop"("order");

-- CreateIndex
CREATE INDEX "DeliveryStop_customer_idx" ON "DeliveryStop"("customer");

-- CreateIndex
CREATE INDEX "DeliveryStop_route_idx" ON "DeliveryStop"("route");

-- CreateIndex
CREATE INDEX "DeliveryStop_slot_idx" ON "DeliveryStop"("slot");

-- CreateIndex
CREATE INDEX "DeliveryStop_lockerSite_idx" ON "DeliveryStop"("lockerSite");

-- CreateIndex
CREATE INDEX "DeliveryStop_status_idx" ON "DeliveryStop"("status");

-- CreateIndex
CREATE INDEX "DeliveryStop_run_idx" ON "DeliveryStop"("run");

-- CreateIndex
CREATE INDEX "DeliveryStop_driver_idx" ON "DeliveryStop"("driver");

-- CreateIndex
CREATE INDEX "DeliveryStop_rescheduledFrom_idx" ON "DeliveryStop"("rescheduledFrom");

-- CreateIndex
CREATE INDEX "DeliveryStop_recurring_idx" ON "DeliveryStop"("recurring");

-- CreateIndex
CREATE INDEX "DeliveryStop_date_route_status_idx" ON "DeliveryStop"("date", "route", "status");

-- CreateIndex
CREATE INDEX "DeliveryStop_run_sequence_idx" ON "DeliveryStop"("run", "sequence");

-- CreateIndex
CREATE INDEX "DeliveryStop_slot_date_idx" ON "DeliveryStop"("slot", "date");

-- CreateIndex
CREATE INDEX "StopEvent_stop_idx" ON "StopEvent"("stop");

-- CreateIndex
CREATE INDEX "StopEvent_actor_idx" ON "StopEvent"("actor");

-- CreateIndex
CREATE INDEX "StopEvent_stop_at_idx" ON "StopEvent"("stop", "at");

-- CreateIndex
CREATE INDEX "RouteRun_route_idx" ON "RouteRun"("route");

-- CreateIndex
CREATE INDEX "RouteRun_date_idx" ON "RouteRun"("date");

-- CreateIndex
CREATE INDEX "RouteRun_driver_idx" ON "RouteRun"("driver");

-- CreateIndex
CREATE UNIQUE INDEX "RouteRun_route_date_driver_key" ON "RouteRun"("route", "date", "driver");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringPickup_publicToken_key" ON "RecurringPickup"("publicToken");

-- CreateIndex
CREATE INDEX "RecurringPickup_customer_idx" ON "RecurringPickup"("customer");

-- CreateIndex
CREATE INDEX "RecurringPickup_address_idx" ON "RecurringPickup"("address");

-- CreateIndex
CREATE INDEX "RecurringPickup_route_idx" ON "RecurringPickup"("route");

-- CreateIndex
CREATE INDEX "RecurringPickup_slot_idx" ON "RecurringPickup"("slot");

-- CreateIndex
CREATE INDEX "RecurringPickup_nextDate_idx" ON "RecurringPickup"("nextDate");

-- CreateIndex
CREATE INDEX "RecurringPickup_autoDeliverySlot_idx" ON "RecurringPickup"("autoDeliverySlot");

-- CreateIndex
CREATE INDEX "RecurringPickup_status_idx" ON "RecurringPickup"("status");

-- CreateIndex
CREATE INDEX "LockerSite_route_idx" ON "LockerSite"("route");

-- CreateIndex
CREATE INDEX "LockerSite_location_idx" ON "LockerSite"("location");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentProvider_code_key" ON "PaymentProvider"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_number_key" ON "Payment"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_idempotencyKey_key" ON "Payment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Payment_provider_idx" ON "Payment"("provider");

-- CreateIndex
CREATE INDEX "Payment_tender_idx" ON "Payment"("tender");

-- CreateIndex
CREATE INDEX "Payment_status_idx" ON "Payment"("status");

-- CreateIndex
CREATE INDEX "Payment_customer_idx" ON "Payment"("customer");

-- CreateIndex
CREATE INDEX "Payment_businessAccount_idx" ON "Payment"("businessAccount");

-- CreateIndex
CREATE INDEX "Payment_invoice_idx" ON "Payment"("invoice");

-- CreateIndex
CREATE INDEX "Payment_providerPaymentId_idx" ON "Payment"("providerPaymentId");

-- CreateIndex
CREATE INDEX "Payment_providerSessionId_idx" ON "Payment"("providerSessionId");

-- CreateIndex
CREATE INDEX "Payment_savedCard_idx" ON "Payment"("savedCard");

-- CreateIndex
CREATE INDEX "Payment_takenBy_idx" ON "Payment"("takenBy");

-- CreateIndex
CREATE INDEX "Payment_location_idx" ON "Payment"("location");

-- CreateIndex
CREATE INDEX "Payment_businessDate_idx" ON "Payment"("businessDate");

-- CreateIndex
CREATE INDEX "Payment_businessDate_location_tender_idx" ON "Payment"("businessDate", "location", "tender");

-- CreateIndex
CREATE INDEX "Payment_status_nextRetryAt_idx" ON "Payment"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "PaymentAllocation_payment_idx" ON "PaymentAllocation"("payment");

-- CreateIndex
CREATE INDEX "PaymentAllocation_order_idx" ON "PaymentAllocation"("order");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAllocation_payment_order_key" ON "PaymentAllocation"("payment", "order");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_idempotencyKey_key" ON "Refund"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Refund_payment_idx" ON "Refund"("payment");

-- CreateIndex
CREATE INDEX "Refund_status_idx" ON "Refund"("status");

-- CreateIndex
CREATE INDEX "Refund_approvedBy_idx" ON "Refund"("approvedBy");

-- CreateIndex
CREATE INDEX "Refund_requestedBy_idx" ON "Refund"("requestedBy");

-- CreateIndex
CREATE INDEX "Refund_claim_idx" ON "Refund"("claim");

-- CreateIndex
CREATE INDEX "Refund_location_idx" ON "Refund"("location");

-- CreateIndex
CREATE INDEX "Refund_businessDate_idx" ON "Refund"("businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "CreditEntry_key_key" ON "CreditEntry"("key");

-- CreateIndex
CREATE INDEX "CreditEntry_customer_idx" ON "CreditEntry"("customer");

-- CreateIndex
CREATE INDEX "CreditEntry_order_idx" ON "CreditEntry"("order");

-- CreateIndex
CREATE INDEX "CreditEntry_payment_idx" ON "CreditEntry"("payment");

-- CreateIndex
CREATE INDEX "CreditEntry_claim_idx" ON "CreditEntry"("claim");

-- CreateIndex
CREATE INDEX "CreditEntry_actor_idx" ON "CreditEntry"("actor");

-- CreateIndex
CREATE INDEX "CreditEntry_customer_createdAt_idx" ON "CreditEntry"("customer", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_invoiceNumber_key" ON "Invoice"("invoiceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_publicToken_key" ON "Invoice"("publicToken");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_idempotencyKey_key" ON "Invoice"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Invoice_businessAccount_idx" ON "Invoice"("businessAccount");

-- CreateIndex
CREATE INDEX "Invoice_status_idx" ON "Invoice"("status");

-- CreateIndex
CREATE INDEX "Invoice_createdBy_idx" ON "Invoice"("createdBy");

-- CreateIndex
CREATE INDEX "Invoice_businessAccount_status_idx" ON "Invoice"("businessAccount", "status");

-- CreateIndex
CREATE INDEX "Invoice_status_dueDate_idx" ON "Invoice"("status", "dueDate");

-- CreateIndex
CREATE INDEX "DayClose_location_idx" ON "DayClose"("location");

-- CreateIndex
CREATE INDEX "DayClose_businessDate_idx" ON "DayClose"("businessDate");

-- CreateIndex
CREATE INDEX "DayClose_closedBy_idx" ON "DayClose"("closedBy");

-- CreateIndex
CREATE INDEX "DayClose_reopenedBy_idx" ON "DayClose"("reopenedBy");

-- CreateIndex
CREATE UNIQUE INDEX "DayClose_location_businessDate_key" ON "DayClose"("location", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "DrawerPayout_key_key" ON "DrawerPayout"("key");

-- CreateIndex
CREATE INDEX "DrawerPayout_location_idx" ON "DrawerPayout"("location");

-- CreateIndex
CREATE INDEX "DrawerPayout_by_idx" ON "DrawerPayout"("by");

-- CreateIndex
CREATE INDEX "DrawerPayout_location_businessDate_idx" ON "DrawerPayout"("location", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookEvent_eventId_key" ON "PaymentWebhookEvent"("eventId");

-- CreateIndex
CREATE INDEX "PaymentWebhookEvent_status_idx" ON "PaymentWebhookEvent"("status");

-- CreateIndex
CREATE INDEX "OrderIssue_order_idx" ON "OrderIssue"("order");

-- CreateIndex
CREATE INDEX "OrderIssue_status_idx" ON "OrderIssue"("status");

-- CreateIndex
CREATE INDEX "OrderIssue_reportedBy_idx" ON "OrderIssue"("reportedBy");

-- CreateIndex
CREATE INDEX "OrderIssue_resolvedBy_idx" ON "OrderIssue"("resolvedBy");

-- CreateIndex
CREATE INDEX "OrderIssue_redoOrder_idx" ON "OrderIssue"("redoOrder");

-- CreateIndex
CREATE UNIQUE INDEX "Claim_number_key" ON "Claim"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Claim_issue_key" ON "Claim"("issue");

-- CreateIndex
CREATE UNIQUE INDEX "Claim_publicToken_key" ON "Claim"("publicToken");

-- CreateIndex
CREATE INDEX "Claim_customer_idx" ON "Claim"("customer");

-- CreateIndex
CREATE INDEX "Claim_order_idx" ON "Claim"("order");

-- CreateIndex
CREATE INDEX "Claim_status_idx" ON "Claim"("status");

-- CreateIndex
CREATE INDEX "Claim_handledBy_idx" ON "Claim"("handledBy");

-- CreateIndex
CREATE INDEX "Claim_openedBy_idx" ON "Claim"("openedBy");

-- CreateIndex
CREATE INDEX "ClaimLine_claim_idx" ON "ClaimLine"("claim");

-- CreateIndex
CREATE INDEX "ClaimLine_garment_idx" ON "ClaimLine"("garment");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyKey_key_key" ON "IdempotencyKey"("key");

-- CreateIndex
CREATE UNIQUE INDEX "ManagerApproval_tokenHash_key" ON "ManagerApproval"("tokenHash");

-- CreateIndex
CREATE INDEX "ManagerApproval_action_idx" ON "ManagerApproval"("action");

-- CreateIndex
CREATE INDEX "ManagerApproval_subjectId_idx" ON "ManagerApproval"("subjectId");

-- CreateIndex
CREATE INDEX "ManagerApproval_requestedBy_idx" ON "ManagerApproval"("requestedBy");

-- CreateIndex
CREATE INDEX "ManagerApproval_approvedBy_idx" ON "ManagerApproval"("approvedBy");

-- CreateIndex
CREATE INDEX "ManagerApproval_at_idx" ON "ManagerApproval"("at");

-- CreateIndex
CREATE INDEX "AuditEvent_actor_idx" ON "AuditEvent"("actor");

-- CreateIndex
CREATE INDEX "AuditEvent_action_idx" ON "AuditEvent"("action");

-- CreateIndex
CREATE INDEX "AuditEvent_subjectKind_idx" ON "AuditEvent"("subjectKind");

-- CreateIndex
CREATE INDEX "AuditEvent_at_idx" ON "AuditEvent"("at");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationLog_deliveryKey_key" ON "NotificationLog"("deliveryKey");

-- CreateIndex
CREATE INDEX "NotificationLog_kind_idx" ON "NotificationLog"("kind");

-- CreateIndex
CREATE INDEX "NotificationLog_status_idx" ON "NotificationLog"("status");

-- CreateIndex
CREATE INDEX "NotificationLog_customer_idx" ON "NotificationLog"("customer");

-- CreateIndex
CREATE INDEX "NotificationLog_order_idx" ON "NotificationLog"("order");

-- CreateIndex
CREATE INDEX "NotificationLog_stop_idx" ON "NotificationLog"("stop");

-- CreateIndex
CREATE INDEX "NotificationLog_invoice_idx" ON "NotificationLog"("invoice");

-- CreateIndex
CREATE INDEX "NotificationLog_claim_idx" ON "NotificationLog"("claim");

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_kind_key" ON "MessageTemplate"("kind");

-- CreateIndex
CREATE INDEX "JobRun_name_idx" ON "JobRun"("name");

-- CreateIndex
CREATE UNIQUE INDEX "_Location_staff_AB_unique" ON "_Location_staff"("A", "B");

-- CreateIndex
CREATE INDEX "_Location_staff_B_index" ON "_Location_staff"("B");

-- CreateIndex
CREATE UNIQUE INDEX "_ServiceSection_upcharges_AB_unique" ON "_ServiceSection_upcharges"("A", "B");

-- CreateIndex
CREATE INDEX "_ServiceSection_upcharges_B_index" ON "_ServiceSection_upcharges"("B");

-- CreateIndex
CREATE UNIQUE INDEX "_Product_upcharges_AB_unique" ON "_Product_upcharges"("A", "B");

-- CreateIndex
CREATE INDEX "_Product_upcharges_B_index" ON "_Product_upcharges"("B");

-- CreateIndex
CREATE UNIQUE INDEX "_Order_transfers_AB_unique" ON "_Order_transfers"("A", "B");

-- CreateIndex
CREATE INDEX "_Order_transfers_B_index" ON "_Order_transfers"("B");

-- CreateIndex
CREATE UNIQUE INDEX "_Garment_issues_AB_unique" ON "_Garment_issues"("A", "B");

-- CreateIndex
CREATE INDEX "_Garment_issues_B_index" ON "_Garment_issues"("B");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_role_fkey" FOREIGN KEY ("role") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_defaultLocation_fkey" FOREIGN KEY ("defaultLocation") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OAuthToken" ADD CONSTRAINT "OAuthToken_user_fkey" FOREIGN KEY ("user") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Location" ADD CONSTRAINT "Location_processingLocation_fkey" FOREIGN KEY ("processingLocation") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClosedDate" ADD CONSTRAINT "ClosedDate_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RackLocation" ADD CONSTRAINT "RackLocation_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssemblySlot" ADD CONSTRAINT "AssemblySlot_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssemblySlot" ADD CONSTRAINT "AssemblySlot_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_section_fkey" FOREIGN KEY ("section") REFERENCES "ServiceSection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_requiresReleaseForm_fkey" FOREIGN KEY ("requiresReleaseForm") REFERENCES "ReleaseForm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_defaultVendor_fkey" FOREIGN KEY ("defaultVendor") REFERENCES "OutsourceVendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListEntry" ADD CONSTRAINT "PriceListEntry_priceList_fkey" FOREIGN KEY ("priceList") REFERENCES "PriceList"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListEntry" ADD CONSTRAINT "PriceListEntry_product_fkey" FOREIGN KEY ("product") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_user_fkey" FOREIGN KEY ("user") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_homeLocation_fkey" FOREIGN KEY ("homeLocation") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_priceList_fkey" FOREIGN KEY ("priceList") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_businessAccount_fkey" FOREIGN KEY ("businessAccount") REFERENCES "BusinessAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_route_fkey" FOREIGN KEY ("route") REFERENCES "Route"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_mergedInto_fkey" FOREIGN KEY ("mergedInto") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAddress" ADD CONSTRAINT "CustomerAddress_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessAccount" ADD CONSTRAINT "BusinessAccount_priceList_fkey" FOREIGN KEY ("priceList") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountContact" ADD CONSTRAINT "AccountContact_account_fkey" FOREIGN KEY ("account") REFERENCES "BusinessAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountContact" ADD CONSTRAINT "AccountContact_user_fkey" FOREIGN KEY ("user") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedCard" ADD CONSTRAINT "SavedCard_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedCard" ADD CONSTRAINT "SavedCard_businessAccount_fkey" FOREIGN KEY ("businessAccount") REFERENCES "BusinessAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_businessAccount_fkey" FOREIGN KEY ("businessAccount") REFERENCES "BusinessAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_intakeLocation_fkey" FOREIGN KEY ("intakeLocation") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_currentLocation_fkey" FOREIGN KEY ("currentLocation") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_processingLocation_fkey" FOREIGN KEY ("processingLocation") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_priceList_fkey" FOREIGN KEY ("priceList") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_promoCode_fkey" FOREIGN KEY ("promoCode") REFERENCES "PromoCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_redoOf_fkey" FOREIGN KEY ("redoOf") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_invoice_fkey" FOREIGN KEY ("invoice") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_lockerSite_fkey" FOREIGN KEY ("lockerSite") REFERENCES "LockerSite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_releasedBy_fkey" FOREIGN KEY ("releasedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_detailedBy_fkey" FOREIGN KEY ("detailedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_disposedBy_fkey" FOREIGN KEY ("disposedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLine" ADD CONSTRAINT "OrderLine_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLine" ADD CONSTRAINT "OrderLine_product_fkey" FOREIGN KEY ("product") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLine" ADD CONSTRAINT "OrderLine_overrideApprovedBy_fkey" FOREIGN KEY ("overrideApprovedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_line_fkey" FOREIGN KEY ("line") REFERENCES "OrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_assemblySlot_fkey" FOREIGN KEY ("assemblySlot") REFERENCES "AssemblySlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_redoOfGarment_fkey" FOREIGN KEY ("redoOfGarment") REFERENCES "Garment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_outsourceJob_fkey" FOREIGN KEY ("outsourceJob") REFERENCES "OutsourceJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_lastScannedBy_fkey" FOREIGN KEY ("lastScannedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_pressedBy_fkey" FOREIGN KEY ("pressedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentEvent" ADD CONSTRAINT "GarmentEvent_garment_fkey" FOREIGN KEY ("garment") REFERENCES "Garment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentEvent" ADD CONSTRAINT "GarmentEvent_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentEvent" ADD CONSTRAINT "GarmentEvent_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentEvent" ADD CONSTRAINT "GarmentEvent_actor_fkey" FOREIGN KEY ("actor") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEvent" ADD CONSTRAINT "OrderEvent_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEvent" ADD CONSTRAINT "OrderEvent_actor_fkey" FOREIGN KEY ("actor") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderAdjustment" ADD CONSTRAINT "OrderAdjustment_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderAdjustment" ADD CONSTRAINT "OrderAdjustment_approvedBy_fkey" FOREIGN KEY ("approvedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPhoto" ADD CONSTRAINT "OrderPhoto_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPhoto" ADD CONSTRAINT "OrderPhoto_garment_fkey" FOREIGN KEY ("garment") REFERENCES "Garment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPhoto" ADD CONSTRAINT "OrderPhoto_stop_fkey" FOREIGN KEY ("stop") REFERENCES "DeliveryStop"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPhoto" ADD CONSTRAINT "OrderPhoto_claim_fkey" FOREIGN KEY ("claim") REFERENCES "Claim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPhoto" ADD CONSTRAINT "OrderPhoto_issue_fkey" FOREIGN KEY ("issue") REFERENCES "OrderIssue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPhoto" ADD CONSTRAINT "OrderPhoto_takenBy_fkey" FOREIGN KEY ("takenBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlterationTask" ADD CONSTRAINT "AlterationTask_line_fkey" FOREIGN KEY ("line") REFERENCES "OrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlterationTask" ADD CONSTRAINT "AlterationTask_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlterationTask" ADD CONSTRAINT "AlterationTask_assignedTo_fkey" FOREIGN KEY ("assignedTo") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlterationTask" ADD CONSTRAINT "AlterationTask_vendor_fkey" FOREIGN KEY ("vendor") REFERENCES "OutsourceVendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlterationTask" ADD CONSTRAINT "AlterationTask_doneBy_fkey" FOREIGN KEY ("doneBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferBatch" ADD CONSTRAINT "TransferBatch_fromLocation_fkey" FOREIGN KEY ("fromLocation") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferBatch" ADD CONSTRAINT "TransferBatch_toLocation_fkey" FOREIGN KEY ("toLocation") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferBatch" ADD CONSTRAINT "TransferBatch_driver_fkey" FOREIGN KEY ("driver") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferBatch" ADD CONSTRAINT "TransferBatch_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferBatch" ADD CONSTRAINT "TransferBatch_receivedBy_fkey" FOREIGN KEY ("receivedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutsourceJob" ADD CONSTRAINT "OutsourceJob_vendor_fkey" FOREIGN KEY ("vendor") REFERENCES "OutsourceVendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutsourceJob" ADD CONSTRAINT "OutsourceJob_sentBy_fkey" FOREIGN KEY ("sentBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutsourceJob" ADD CONSTRAINT "OutsourceJob_receivedBy_fkey" FOREIGN KEY ("receivedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentLabel" ADD CONSTRAINT "GarmentLabel_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentLabel" ADD CONSTRAINT "GarmentLabel_product_fkey" FOREIGN KEY ("product") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentLabel" ADD CONSTRAINT "GarmentLabel_lastOrder_fkey" FOREIGN KEY ("lastOrder") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Route" ADD CONSTRAINT "Route_priceList_fkey" FOREIGN KEY ("priceList") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Route" ADD CONSTRAINT "Route_defaultDriver_fkey" FOREIGN KEY ("defaultDriver") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Route" ADD CONSTRAINT "Route_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteSlot" ADD CONSTRAINT "RouteSlot_route_fkey" FOREIGN KEY ("route") REFERENCES "Route"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_route_fkey" FOREIGN KEY ("route") REFERENCES "Route"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_slot_fkey" FOREIGN KEY ("slot") REFERENCES "RouteSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_lockerSite_fkey" FOREIGN KEY ("lockerSite") REFERENCES "LockerSite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_run_fkey" FOREIGN KEY ("run") REFERENCES "RouteRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_driver_fkey" FOREIGN KEY ("driver") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_rescheduledFrom_fkey" FOREIGN KEY ("rescheduledFrom") REFERENCES "DeliveryStop"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_recurring_fkey" FOREIGN KEY ("recurring") REFERENCES "RecurringPickup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StopEvent" ADD CONSTRAINT "StopEvent_stop_fkey" FOREIGN KEY ("stop") REFERENCES "DeliveryStop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StopEvent" ADD CONSTRAINT "StopEvent_actor_fkey" FOREIGN KEY ("actor") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteRun" ADD CONSTRAINT "RouteRun_route_fkey" FOREIGN KEY ("route") REFERENCES "Route"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteRun" ADD CONSTRAINT "RouteRun_driver_fkey" FOREIGN KEY ("driver") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringPickup" ADD CONSTRAINT "RecurringPickup_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringPickup" ADD CONSTRAINT "RecurringPickup_address_fkey" FOREIGN KEY ("address") REFERENCES "CustomerAddress"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringPickup" ADD CONSTRAINT "RecurringPickup_route_fkey" FOREIGN KEY ("route") REFERENCES "Route"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringPickup" ADD CONSTRAINT "RecurringPickup_slot_fkey" FOREIGN KEY ("slot") REFERENCES "RouteSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringPickup" ADD CONSTRAINT "RecurringPickup_autoDeliverySlot_fkey" FOREIGN KEY ("autoDeliverySlot") REFERENCES "RouteSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LockerSite" ADD CONSTRAINT "LockerSite_route_fkey" FOREIGN KEY ("route") REFERENCES "Route"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LockerSite" ADD CONSTRAINT "LockerSite_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_provider_fkey" FOREIGN KEY ("provider") REFERENCES "PaymentProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_businessAccount_fkey" FOREIGN KEY ("businessAccount") REFERENCES "BusinessAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoice_fkey" FOREIGN KEY ("invoice") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_savedCard_fkey" FOREIGN KEY ("savedCard") REFERENCES "SavedCard"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_takenBy_fkey" FOREIGN KEY ("takenBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_payment_fkey" FOREIGN KEY ("payment") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_payment_fkey" FOREIGN KEY ("payment") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_approvedBy_fkey" FOREIGN KEY ("approvedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_claim_fkey" FOREIGN KEY ("claim") REFERENCES "Claim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_payment_fkey" FOREIGN KEY ("payment") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_claim_fkey" FOREIGN KEY ("claim") REFERENCES "Claim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_actor_fkey" FOREIGN KEY ("actor") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_businessAccount_fkey" FOREIGN KEY ("businessAccount") REFERENCES "BusinessAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DayClose" ADD CONSTRAINT "DayClose_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DayClose" ADD CONSTRAINT "DayClose_closedBy_fkey" FOREIGN KEY ("closedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DayClose" ADD CONSTRAINT "DayClose_reopenedBy_fkey" FOREIGN KEY ("reopenedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DrawerPayout" ADD CONSTRAINT "DrawerPayout_location_fkey" FOREIGN KEY ("location") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DrawerPayout" ADD CONSTRAINT "DrawerPayout_by_fkey" FOREIGN KEY ("by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderIssue" ADD CONSTRAINT "OrderIssue_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderIssue" ADD CONSTRAINT "OrderIssue_reportedBy_fkey" FOREIGN KEY ("reportedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderIssue" ADD CONSTRAINT "OrderIssue_resolvedBy_fkey" FOREIGN KEY ("resolvedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderIssue" ADD CONSTRAINT "OrderIssue_redoOrder_fkey" FOREIGN KEY ("redoOrder") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_issue_fkey" FOREIGN KEY ("issue") REFERENCES "OrderIssue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_handledBy_fkey" FOREIGN KEY ("handledBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_openedBy_fkey" FOREIGN KEY ("openedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimLine" ADD CONSTRAINT "ClaimLine_claim_fkey" FOREIGN KEY ("claim") REFERENCES "Claim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimLine" ADD CONSTRAINT "ClaimLine_garment_fkey" FOREIGN KEY ("garment") REFERENCES "Garment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerApproval" ADD CONSTRAINT "ManagerApproval_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerApproval" ADD CONSTRAINT "ManagerApproval_approvedBy_fkey" FOREIGN KEY ("approvedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actor_fkey" FOREIGN KEY ("actor") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_customer_fkey" FOREIGN KEY ("customer") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_order_fkey" FOREIGN KEY ("order") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_stop_fkey" FOREIGN KEY ("stop") REFERENCES "DeliveryStop"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_invoice_fkey" FOREIGN KEY ("invoice") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_claim_fkey" FOREIGN KEY ("claim") REFERENCES "Claim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Location_staff" ADD CONSTRAINT "_Location_staff_A_fkey" FOREIGN KEY ("A") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Location_staff" ADD CONSTRAINT "_Location_staff_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ServiceSection_upcharges" ADD CONSTRAINT "_ServiceSection_upcharges_A_fkey" FOREIGN KEY ("A") REFERENCES "ServiceSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ServiceSection_upcharges" ADD CONSTRAINT "_ServiceSection_upcharges_B_fkey" FOREIGN KEY ("B") REFERENCES "Upcharge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Product_upcharges" ADD CONSTRAINT "_Product_upcharges_A_fkey" FOREIGN KEY ("A") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Product_upcharges" ADD CONSTRAINT "_Product_upcharges_B_fkey" FOREIGN KEY ("B") REFERENCES "Upcharge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Order_transfers" ADD CONSTRAINT "_Order_transfers_A_fkey" FOREIGN KEY ("A") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Order_transfers" ADD CONSTRAINT "_Order_transfers_B_fkey" FOREIGN KEY ("B") REFERENCES "TransferBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Garment_issues" ADD CONSTRAINT "_Garment_issues_A_fkey" FOREIGN KEY ("A") REFERENCES "Garment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Garment_issues" ADD CONSTRAINT "_Garment_issues_B_fkey" FOREIGN KEY ("B") REFERENCES "OrderIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;
