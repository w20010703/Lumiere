# Clothing Preference Analyzer

Demo for uploading outfit photos + a short prompt to produce a structured preference JSON.

## Setup
1. Clone & install workspaces
   ```bash
   git clone <repo>
   cd Product_Studio_Fashion_App
   npm install
   ```
2. Copy env template and add your Gemini key
   ```bash
   cp .env.example .env
   # inside .env
   GEMINI_API_KEY=your_key
   ```

## Run
```bash
npm run dev
```
This runs both apps:
- `apps/server` (Express + Gemini)
- `apps/web` (Tailwind watcher that keeps `styles.css` up to date)

Open http://localhost:3000 when the server logs “listening”.

## Structure
```
apps/
  server/    # Express + Gemini API
  web/       # Static React UI + Tailwind build
```

## Example Input
- **Prompt**
  ```
  I like comfortable, casual clothes, often in neutral colors. I prefer natural fabrics like cotton and linen. I look for timeless pieces rather than trendy ones.
  ```
- **Image**
  ```
  @examples/image.png
  ```

## Recommendation Flow - Sequential Prompts

Here's a step-by-step example of how to use the recommendation system:

### Step 1: Build User Profile
**Prompt 1:** (Preference Update)
```
I like comfortable, casual clothes, often in neutral colors. I prefer natural fabrics like cotton and linen. I look for timeless pieces rather than trendy ones. I am a woman. 
```

**Expected Result:** System extracts:
- Gender: Women
- Occasion: Casual
- Colors: black, white, grey
- Notes about style preferences

---

### Step 2: Request Recommendation (With Enough Info)
**Prompt 2:** (Recommendation Request)
```
Can you recommend some casual t-shirts for me?
```

**Expected Result:** System filters dataset by:
- Gender: Women
- Usage: Casual
- Type: Tshirts
- Returns 3-5 product recommendations with images

---

### Step 3: Request Recommendation (Missing Info)
**Prompt 3:** (Recommendation Request - New Session or Missing Attributes)
```
I need some recommendations for formal wear
```

**Expected Result:** System asks questions like:
- "What gender are you shopping for? (Men/Women/Boys/Girls)"
- "What specific type of formal wear are you looking for? (Shirts, Dresses, Suits, etc.)"

---

### Step 4: Answer Questions & Get Recommendations
**Prompt 4:** (Preference Update - Answering Questions)
```
I'm shopping for men's formal shirts
```

**Expected Result:** System updates profile with:
- Gender: Men
- Occasion: Formal
- Styles: Shirts

**Prompt 5:** (Recommendation Request)
```
Now recommend some formal shirts
```

**Expected Result:** System returns recommendations filtered by:
- Gender: Men
- Usage: Formal
- Type: Shirts

---

### Alternative Flow: All-in-One Recommendation
**Prompt:** (Recommendation Request with All Info)
```
Recommend casual blue jeans for men
```

**Expected Result:** System extracts from query:
- Gender: Men
- Usage: Casual
- Colors: blue
- Type: Jeans
- Returns filtered recommendations immediately

---

### Tips for Best Results:
1. **Be specific**: Include gender, occasion, and item type in recommendation requests
2. **Build profile first**: Share preferences before asking for recommendations
3. **Answer questions**: If the system asks questions, provide answers in your next message
4. **Use natural language**: The system understands phrases like "casual shirts for women" or "formal wear for men"
